import { nativeExperience } from './experience'

let pendingNativeCopy: Promise<void> | undefined

async function writeText(text: string): Promise<void> {
  if (nativeExperience?.copyText) {
    try {
      await nativeExperience.copyText({ text })
      return
    } catch {
      // Older native shells can still use a browser clipboard if available.
    }
  }
  if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
  await navigator.clipboard.writeText(text)
}

// Keep native bridge writes (including fallback) in the order of user actions.
export async function copyText(text: string): Promise<void> {
  if (!text) throw new Error('empty text')
  if (!nativeExperience?.copyText) return writeText(text)

  const previous = pendingNativeCopy
  const current = previous ? previous.catch(() => {}).then(() => writeText(text)) : writeText(text)
  pendingNativeCopy = current
  try {
    await current
  } finally {
    if (pendingNativeCopy === current) pendingNativeCopy = undefined
  }
}
