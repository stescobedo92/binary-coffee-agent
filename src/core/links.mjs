// Both the renderer and the native browser launcher validate the destination.
export function webUrl(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\/[^/]/i.test(raw) || /[\x00-\x20\x7f\\]/.test(raw)) return
  try {
    const url = new URL(raw)
    if (url.hostname && !url.username && !url.password) return url.href
  } catch {
    // Incomplete URLs are ordinary text while an answer is streaming.
  }
}
