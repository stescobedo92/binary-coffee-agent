import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  utimesSync,
  readdirSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { join } from 'node:path'

import profile from '../assets/windows-terminal.json' with { type: 'json' }
const { guid } = profile
// A profile fragment belongs only to BNCF. Never edit settings.json, other
// profiles or the default terminal. Windows Terminal owns the non-cell margins.
export function terminalProfile(root) {
  return {
    ...profile,
    commandline:
      '"' + process.execPath + '" "' + join(root, 'bin', 'bncf.mjs') + '" --terminal --inline',
  }
}

export async function ensureProfile(root) {
  const dir = join(
    process.env.LOCALAPPDATA,
    'Microsoft',
    'Windows Terminal',
    'Fragments',
    'Binary Coffee',
  )
  const path = join(dir, 'bncf.json')
  const fragment = JSON.stringify({ profiles: [terminalProfile(root)] }, null, 2) + '\n'
  if (existsSync(path)) {
    const existing = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
    // Upgrade only the exact, unmodified profile previously generated here.
    const previous = terminalProfile(root)
    previous.font = { ...previous.font, cellHeight: '18px' }
    if (!isDeepStrictEqual(existing, { profiles: [previous] }))
      return existing.profiles?.some((p) => p.guid === guid) === true
    const temp = path + '.' + process.pid + '.tmp'
    writeFileSync(temp, fragment, { flag: 'wx' })
    try {
      renameSync(temp, path)
    } catch (error) {
      unlinkSync(temp)
      throw error
    }
  } else {
    mkdirSync(dir, { recursive: true })
    writeFileSync(path, fragment, { flag: 'wx' })
  }
  // An existing Windows Terminal instance caches the profile list. Notify
  // its watcher once on installation. Only Windows Terminal writes its JSON.
  const settings = join(
    process.env.LOCALAPPDATA,
    'Packages',
    'Microsoft.WindowsTerminal_8wekyb3d8bbwe',
    'LocalState',
    'settings.json',
  )
  if (existsSync(settings)) {
    try {
      const { atime } = statSync(settings)
      utimesSync(settings, atime, new Date())
      await wait(800)
    } catch {
      /* Terminal will discover the fragment on its next cold start. */
    }
  }
  return true
}

export async function launchTerminal(root, args) {
  const interactive = process.stdin.isTTY && process.stdout.isTTY
  const inTerminal = interactive && !!process.env.WT_SESSION
  if (
    process.platform !== 'win32' ||
    !process.env.LOCALAPPDATA ||
    process.env.SSH_CONNECTION ||
    (interactive && !inTerminal) ||
    args.some((a) =>
      [
        '--inline',
        '--fullscreen',
        '--web',
        '--native',
        '--help',
        '--version',
        '-h',
        '-v',
        'login',
      ].includes(a),
    ) ||
    process.env.WT_PROFILE_ID?.toLowerCase() === guid
  )
    return false
  const wt = join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'wt.exe')
  const cwd = process.cwd()
  // wt treats semicolons as a separator between commands, even without a shell.
  if ([...args, process.execPath, root, cwd].some((arg) => /[;"\r\n]/.test(arg))) return false
  try {
    // Windows app execution aliases can fail stat() even when the OS resolves them.
    if (
      !readdirSync(join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps')).some(
        (name) => name.toLowerCase() === 'wt.exe',
      )
    )
      return false
    if (!(await ensureProfile(root))) return false
    const child = spawn(
      wt,
      [
        // Reuse the active Windows Terminal window. Only the new tab gets
        // zero padding, an opaque background and a hidden host scrollbar.
        ...(inTerminal ? ['-w', '0'] : ['-w', 'new', '-M']),
        'new-tab',
        '-p',
        guid,
        '-d',
        cwd,
        '--title',
        'Binary Coffee',
        '--suppressApplicationTitle',
        process.execPath,
        join(root, 'bin', 'bncf.mjs'),
        ...args,
        '--inline',
      ],
      { stdio: 'ignore' },
    )
    return await new Promise((resolve) => {
      child.once('error', () => resolve(false))
      child.once('exit', (code) => resolve(code === 0))
    })
  } catch {
    return false
  }
}
