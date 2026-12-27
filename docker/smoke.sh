#!/usr/bin/env bash
# Linux CI only. Build with network access, then test a disposable offline
# profile, its keyring and bind mount without authenticating or sending prompts.
set -euo pipefail
cd "$(dirname "$0")/.."
node --experimental-strip-types --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chownSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dockerCommand, dockerLaunchArgs, stopDocker } from './src/docker.ts'

const uid = process.getuid() || 1000
const profiles = ['one', 'two'].map(marker => {
  const home = mkdtempSync(join(tmpdir(), 'agyswarm CI, '))
  const dir = join(home, 'worktrees', 'trial')
  mkdirSync(dir, {recursive:true, mode:0o700})
  if(!process.getuid()){
    chownSync(join(home,'worktrees'),uid,1000)
    chownSync(dir,uid,1000)
  }
  const args=dockerLaunchArgs(home)
  const name=args[args.indexOf('--name')+1]
  return {marker,home,dir,args,name,pass:randomBytes(24).toString('hex')}
})
const image = profiles[0].name + ':ci'
const docker = (args, input) => execFileSync('docker', args, { input, encoding: 'utf8', timeout: 45_000 })
try {
  execFileSync('docker', ['build', '-t', image, '--build-arg', 'WORKER_UID=' + uid, 'docker'], { stdio: 'inherit' })
  for (const first of [true, false]) {
    for(const {home,dir,args,name,pass,marker} of profiles){
      docker([...args.slice(0, -1), '--network=none', image])
      docker(['exec', '-i', name, 'agyswarm-profile', 'unlock'], pass + '\n' + (first ? pass + '\n' : ''))
      const task = dockerCommand(home, dir, false)
      const version=docker([...task.args,'--version']).trim()
      assert.match(version, /\d+\.\d+\.\d+/)
      const runNode=script=>docker([...task.args.slice(0,-1),'node','-e',script,marker])
      if (first) runNode('require("node:fs").writeFileSync("/home/node/marker", process.argv[1])')
      runNode('const fs=require("node:fs"); fs.writeFileSync("test", process.cwd()+":"+fs.readFileSync("/home/node/marker","utf8"))')
      console.log('Checked',marker,'with agy',version)
    }
    for(const {dir,marker,home} of profiles) {
      assert.equal(readFileSync(join(dir,'test'),'utf8'),'/work/trial:'+marker)
      await stopDocker(home)
    }
  }
  console.log('Verified two profile keyrings, independent home volumes, restart, CLI, process supervisor and checkout mounts.')
} finally {
  for(const {home,name} of profiles) {
    await stopDocker(home)
    try { docker(['volume','rm',name+'-home']) } catch { /* The build may have failed before creation. */ }
    rmSync(home, { recursive: true, force: true })
  }
  try { docker(['image','rm',image]) } catch { /* As above. */ }
}
NODE
