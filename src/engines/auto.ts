import { lstatSync } from 'node:fs'
import { join } from 'node:path'

// Only local relative resources from the built-in file tools qualify. A new
// file may have missing parents. Existing symlinks, junctions and hard links
// require manual review even when their names appear to be inside the project.
export function localPath(directory: string, resource: string, write: boolean) {
  if (!resource || /[\x00-\x1f:*?"<>|]/.test(resource)) return false
  if (resource === '.') return !write
  const parts = resource.split(/[\\/]/)
  if (
    parts.some(
      (name) =>
        !name ||
        name.startsWith('.') ||
        /[. ]$/.test(name) ||
        /^(?:node_modules|id_rsa|id_ed25519|credentials|secrets?|con|aux|nul|prn|com\d|lpt\d)(?:\.|$)|\.(?:pem|pfx|key|p12|kdbx)$/i.test(
          name,
        ),
    )
  )
    return false
  try {
    let current = directory
    for (const name of parts) {
      current = join(current, name)
      const stat = lstatSync(current, { throwIfNoEntry: false })
      if (!stat) return true
      if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) return false
    }
    return true
  } catch {
    return false
  }
}

export function autoEligible(
  directory: string,
  tool: { name: string; server?: string } | undefined,
  action: string,
  resources: string[],
  files?: unknown,
) {
  if (!tool || tool.server) return false
  if (['question', 'todowrite', 'todoread'].includes(action)) return tool.name === action
  if (!resources.length) return false
  if (
    ['read', 'list', 'glob', 'grep'].includes(action) &&
    ['read', 'list', 'glob', 'grep'].includes(tool.name)
  )
    return resources.every((path) => localPath(directory, path, false))
  if (action !== 'edit' || !['edit', 'write', 'patch', 'apply_patch', 'multiedit'].includes(tool.name))
    return false
  // Require a preview for each target. Moves, deletes and opaque operations
  // go through the normal approval UI.
  return (
    Array.isArray(files) &&
    files.length === resources.length &&
    resources.every(
      (path) =>
        localPath(directory, path, true) &&
        files.some(
          (file) =>
            file?.file === path &&
            typeof file.patch === 'string' &&
            file.patch.trim().length > 0 &&
            file.status !== 'deleted' &&
            !/^\+\+\+ \/dev\/null/m.test(file.patch),
        ),
    )
  )
}
