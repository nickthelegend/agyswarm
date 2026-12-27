# Run in a clean x64 or ARM64 Windows CI user account. No browser or sign-in is started.
param(
    [string] $Installer,
    [ValidateSet('x64', 'arm64')]
    [string] $Arch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$version = (Get-Content -Raw (Join-Path $root 'package.json') | ConvertFrom-Json).version
if (-not $Installer) {
    $Installer = Join-Path $root "release/AgySwarm-$version-win-$Arch-Setup.exe"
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
    Invoke-Setup $Installer "/S /D=$install"
    foreach ($relative in 'AgySwarm.exe','Launch.cmd','runtime/node.exe','runtime/LICENSE','dist/src/cli.js','Uninstall.exe') {
        if (-not (Test-Path -LiteralPath (Join-Path $install $relative))) { throw "Missing $relative" }
    }
    if (-not (Test-Path $shortcut) -or (Test-Path $desktop)) { throw 'Incorrect shortcut selection.' }
    $entry = Get-ItemProperty $registry
    if ($entry.DisplayVersion -ne $version -or $entry.InstallLocation -ne $install) {
        throw 'Incorrect per-user installation metadata.'
    }
    $cpu = & (Join-Path $install 'runtime/node.exe') -p 'process.arch'
    if ($LASTEXITCODE -ne 0 -or $cpu -ne $Arch) { throw 'Unexpected Node architecture.' }
    $help = & (Join-Path $install 'Launch.cmd') --help
    if ($LASTEXITCODE -ne 0 -or ($help -join ' ') -notmatch 'agyswarm login') { throw 'CLI help failed.' }
    $sentinel = Join-Path $install 'dist/keep.txt'
    Set-Content -LiteralPath $sentinel -Value 'keep' -NoNewline
    Invoke-Setup $uninstall '/S'
    if ((Test-Path $registry) -or (Test-Path $shortcut) -or (Test-Path $uninstall) -or
        (Test-Path (Join-Path $install 'runtime/node.exe')) -or (Test-Path (Join-Path $install 'dist/src/cli.js'))) {
        throw 'Uninstall left behind installed files, a shortcut or registry metadata.'
    }
    if ((Get-Content -Raw $sentinel) -ne 'keep' -or (Get-Content -Raw $state) -ne 'preserve') {
        throw 'Uninstall changed user data.'
    }
    Write-Output 'Windows setup, bundled CLI and uninstall passed.'
} finally {
    $env:AGYSWARM_HOME = $oldHome
    if ((Test-Path $uninstall) -and (Test-Path $registry)) { Invoke-Setup $uninstall '/S' }
    if (Test-Path -LiteralPath $temp) { Remove-Item -Recurse -Force -LiteralPath $temp }
}
