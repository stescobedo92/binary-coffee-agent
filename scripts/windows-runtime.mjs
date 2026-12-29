import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { windowsPackages } from '../bin/runtime.mjs'

// Opt-in installation. npm ci checks the archive integrity from our lockfile.
// Publish each package only when installed successfully. Never replace a running binary.
const packages = windowsPackages()
const npm = process.env.npm_execpath
if (!packages.length || !npm) throw Error('Run npm run setup:windows on Windows x64.')
for (const { name, spec, dir, binary } of packages) {
  if (!existsSync(binary)) {
    if (existsSync(dir)) throw Error('Incomplete runtime installation in ' + dir)
    const manifest = {
      name: 'bncf-windows-runtime',
      private: true,
      version: '1.0.0',
      dependencies: { [name]: spec.version },
    }
    const lock = {
      name: manifest.name,
      version: manifest.version,
      lockfileVersion: 3,
      requires: true,
      packages: { '': manifest, ['node_modules/' + name]: spec },
    }
    mkdirSync(dirname(dir), { recursive: true })
    const temp = mkdtempSync(dir + '-install-')
    writeFileSync(join(temp, 'package.json'), JSON.stringify(manifest))
    writeFileSync(join(temp, 'package-lock.json'), JSON.stringify(lock))
    execFileSync(
      process.execPath,
      [npm, 'ci', '--prefix', temp, '--ignore-scripts', '--no-audit', '--no-fund'],
      {
        cwd: temp,
        windowsHide: true,
        stdio: 'inherit',
      },
    )
    if (!existsSync(join(temp, 'node_modules', name, 'bin', basename(binary))))
      throw Error('Missing executable for ' + name)
    renameSync(temp, dir)
  }
  console.log('Binary Coffee · ' + name + ' ' + spec.version)
}
