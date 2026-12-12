export const isMacUserAgent = (ua: string) => /\bMacintosh\b/.test(ua)
export const isMac = isMacUserAgent(globalThis.navigator?.userAgent ?? '')

type ComposerKey = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'altKey' | 'ctrlKey' | 'metaKey'>

export function sendsComposer(event: ComposerKey, mac = isMac) {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing && !event.altKey
    && !(mac ? event.ctrlKey : event.metaKey)
}

export const composerShortcuts = isMac ? 'Enter Meta+Enter' : 'Enter Control+Enter'
