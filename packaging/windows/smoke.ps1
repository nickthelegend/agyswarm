# Run in a clean x64 or ARM64 Windows CI user account. Profile checks use ephemeral hosted runners only.
param(
    [string] $Installer,
    [ValidateSet('standalone', 'wsl', 'docker')]
    [string] $Edition = 'standalone',
    [switch] $CheckUpgrade,
    [switch] $CheckProfiles,
    [ValidateSet('x64', 'arm64')]
    [string] $Arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$version = (Get-Content -Raw (Join-Path $root 'package.json') | ConvertFrom-Json).version
$label = @{ standalone = 'Standalone'; wsl = 'WSL'; docker = 'Docker' }[$Edition]
if (-not $Installer) {
    $Installer = Join-Path $root "release/AgySwarm-$version-win-$Arch-$Edition-Setup.exe"
}
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$registry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AgySwarm'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'AgySwarm.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'AgySwarm.lnk'
if ((Test-Path $registry) -or (Test-Path $shortcut) -or (Test-Path $desktop)) {
    throw 'Use a clean account without an existing AgySwarm installation or shortcut.'
}

function Invoke-Setup([string] $Executable, [string] $Arguments) {
    $p = Start-Process -FilePath $Executable -ArgumentList $Arguments -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Installer process returned $($p.ExitCode)." }
}

$temp = Join-Path ([IO.Path]::GetTempPath()) ('AgySwarm test ' + [guid]::NewGuid())
$install = Join-Path $temp 'Program Files'
$uninstall = Join-Path $install 'Uninstall.exe'
$oldHome = $env:AGYSWARM_HOME
try {
    $env:AGYSWARM_HOME = Join-Path $temp 'User data'
    New-Item -ItemType Directory -Path $env:AGYSWARM_HOME -Force | Out-Null
    $state = Join-Path $env:AGYSWARM_HOME 'state.json'
    Set-Content -LiteralPath $state -Value 'preserve' -NoNewline
    # NSIS requires /D to be last and unquoted, even with embedded spaces.
    $sentinel = Join-Path $install 'dist/keep.txt'
    if ($CheckUpgrade) {
        if ($Edition -eq 'standalone') { throw 'Choose a different edition for the upgrade test.' }
        $prior = Join-Path $root "release/AgySwarm-$version-win-$Arch-standalone-Setup.exe"
        Invoke-Setup $prior "/S /D=$install"
        if ((Get-ItemProperty $registry).Edition -cne 'standalone') { throw 'Baseline install failed.' }
        Set-Content -LiteralPath $sentinel -Value 'keep' -NoNewline
    }
    Invoke-Setup $Installer "/S /D=$install"
    if ($CheckUpgrade -and (Get-Content -Raw $sentinel) -ne 'keep') {
        throw 'Edition upgrade removed a user file.'
    }
    foreach ($relative in 'AgySwarm.exe','Launch.cmd','runtime/node.exe','runtime/AgySwarmProfiles.exe','dist/src/windows-child.js','dist/src/skill-reader.mjs','runtime/LICENSE','dist/src/cli.js','Uninstall.exe') {
        if (-not (Test-Path -LiteralPath (Join-Path $install $relative))) { throw "Missing $relative" }
    }
    if (-not (Test-Path $shortcut) -or (Test-Path $desktop)) { throw 'Incorrect shortcut selection.' }
    $entry = Get-ItemProperty $registry
    $manifest = Get-Content -Raw (Join-Path $install 'package.json') | ConvertFrom-Json
    if ($manifest.agyswarmEdition -cne $Edition -or $manifest.version -ne $version) {
        throw 'Incorrect installed package version or edition.'
    }
    if ($entry.DisplayVersion -ne $version -or $entry.InstallLocation -ne $install -or
        $entry.Edition -cne $Edition -or $entry.DisplayName -cne "AgySwarm $label") {
        throw 'Incorrect per-user installation metadata.'
    }
    $launcherInfo = (Get-Item (Join-Path $install 'AgySwarm.exe')).VersionInfo
    if ($launcherInfo.FileDescription -cne "AgySwarm $label launcher") { throw 'Incorrect launcher edition.' }
    $cpu = & (Join-Path $install 'runtime/node.exe') -p 'process.arch'
    if ($LASTEXITCODE -ne 0 -or $cpu -ne $Arch) { throw 'Unexpected Node architecture.' }
    $help = & (Join-Path $install 'Launch.cmd') --help
    if ($LASTEXITCODE -ne 0 -or ($help -join ' ') -notmatch 'agyswarm login') { throw 'CLI help failed.' }
    # Exercise the actual Start menu target. Keep the server off the desktop.
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    $env:AGYSWARM_HOME = Join-Path $temp 'Fresh launch'
    $lock = Join-Path $env:AGYSWARM_HOME 'server.lock'
    $reopen = Join-Path $env:AGYSWARM_HOME 'desktop.pipe'
    $launcher = Start-Process -FilePath (Join-Path $install 'AgySwarm.exe') -ArgumentList "--no-open --port $port" -PassThru
    try {
        if (-not $launcher.WaitForExit(15000) -or $launcher.ExitCode -ne 0) { throw 'EXE failed to start.' }
        $ready = $false
        for ($i = 0; $i -lt 40; $i++) {
            if ((Test-Path $lock) -and (Test-Path $reopen)) {
                try {
                    $page = Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -NoProxy -TimeoutSec 3
                    if ($page.StatusCode -eq 200 -and $page.Content -match 'AgySwarm') { $ready = $true; break }
                } catch { }
            }
            Start-Sleep -Milliseconds 250
        }
        if (-not $ready) { throw 'Installed EXE failed to serve the UI.' }
        if ($CheckUpgrade) {
            $blocked = Start-Process -FilePath $prior -ArgumentList "/S /D=$install" -Wait -PassThru
            if ($blocked.ExitCode -eq 0 -or (Get-ItemProperty $registry).Edition -cne $Edition) {
                throw 'Setup replaced an active installation.'
            }
        }
    } finally {
        if (Test-Path $lock) {
            $server = Get-Process -Id ([int](Get-Content -Raw $lock)) -ErrorAction SilentlyContinue
            if ($server -and $server.Path -eq (Join-Path $install 'runtime\node.exe')) {
                $server.Kill()
                $server.WaitForExit()
                $server.Dispose()
            }
        }
    }
    if ($CheckProfiles) {
        if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') {
            throw 'Profile checks only run on disposable GitHub-hosted Windows runners.'
        }
        # Use the app, runtime and worker helper from the installed package.
        $checks = Join-Path $install 'scripts'
        $fixture = Join-Path $install 'runtime/fixture.exe'
        New-Item -ItemType Directory $checks | Out-Null
        try {
            Copy-Item (Join-Path $root 'scripts/profiles-check.mjs') $checks
            Copy-Item (Join-Path $root 'release/fixture.exe') $fixture
            Push-Location $install
            try {
                & (Join-Path $install 'runtime/node.exe') (Join-Path $checks 'profiles-check.mjs')
                if ($LASTEXITCODE -ne 0) { throw 'Installed Windows profile checks failed.' }
            } finally { Pop-Location }
        } finally {
            Remove-Item -LiteralPath (Join-Path $checks 'profiles-check.mjs'), $fixture -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $checks
        }
    }
    Set-Content -LiteralPath $sentinel -Value 'keep' -NoNewline
    # Reproduce a short-lived lock after process shutdown. The uninstaller
    # should wait for the runtime instead of immediately abandoning removal.
    if ($CheckUpgrade) {
        $handle = [IO.File]::Open((Join-Path $install 'runtime/node.exe'), 'Open', 'Read', 'Read')
        try {
            $removing = Start-Process -FilePath $uninstall -ArgumentList '/S' -PassThru
            Start-Sleep -Milliseconds 1600
            if (-not (Test-Path $registry)) { throw 'Uninstalled while the runtime was locked.' }
        } finally {
            $handle.Dispose()
        }
        if (-not $removing.WaitForExit(15000) -or $removing.ExitCode -ne 0) { throw 'Uninstall failed.' }
    } else {
        Invoke-Setup $uninstall '/S'
    }
    $paths = @($registry, $shortcut, $uninstall, (Join-Path $install 'AgySwarm.exe'),
        (Join-Path $install 'package.json'), (Join-Path $install 'runtime/AgySwarmProfiles.exe'), (Join-Path $install 'runtime/node.exe'), (Join-Path $install 'dist/src/cli.js'))
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $left = @($paths | Where-Object {Test-Path -LiteralPath $_})
        if (-not $left.Count) { break }
        Start-Sleep -Milliseconds 200
    } while ($timer.Elapsed.TotalSeconds -lt 5)
    if ($left.Count) { throw "Uninstall left installed files or registration after 5 seconds: $left" }
    if ((Get-Content -Raw $sentinel) -ne 'keep' -or (Get-Content -Raw $state) -ne 'preserve') {
        throw 'Uninstall changed user data.'
    }
    Write-Output "Windows $Arch $label setup, bundled CLI, EXE launch and uninstall passed."
} finally {
    $env:AGYSWARM_HOME = $oldHome
    if ((Test-Path $uninstall) -and (Test-Path $registry)) { Invoke-Setup $uninstall '/S' }
    if (Test-Path -LiteralPath $temp) { Remove-Item -Recurse -Force -LiteralPath $temp }
}
