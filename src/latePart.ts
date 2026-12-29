// Code parts fetched after the first screen (English copy, update history). A page left open across a
// deploy asks for a file the server no longer has; only the new page knows the new file names.
import { isApp } from './platform.ts'

const RELOADED_KEY = 'sosang-part-reload'

/** Opens the page afresh when a part is missing on a server that answers. False: offline, in the
 *  app (its parts are inside it), or already tried in the last minute, so the page stays as it is. */
export async function reloadForMissingPart(): Promise<boolean> {
  if (isApp()) return false
  try {
    if (Date.now() - Number(window.sessionStorage.getItem(RELOADED_KEY) || 0) < 60_000) return false
    if (!(await fetch('/', { cache: 'no-store' })).ok) return false
    window.sessionStorage.setItem(RELOADED_KEY, String(Date.now()))
  } catch { return false }
  window.location.reload()
  return true
}
