export type Language = 'zh-Hant' | 'en'
export type ConsentState = 'granted' | 'declined'

const LANGUAGE_KEY = 'streamgrid.language'
const CONSENT_KEY = 'streamgrid.consent'

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null

  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function readStoredLanguage(): Language | null {
  try {
    const value = getStorage()?.getItem(LANGUAGE_KEY)
    return value === 'zh-Hant' || value === 'en' ? value : null
  } catch {
    return null
  }
}

export function writeStoredLanguage(language: Language): boolean {
  try {
    const storage = getStorage()
    if (!storage) return false
    storage.setItem(LANGUAGE_KEY, language)
    return true
  } catch {
    return false
  }
}

export function readStoredConsent(): ConsentState | null {
  try {
    const value = getStorage()?.getItem(CONSENT_KEY)
    return value === 'granted' || value === 'declined' ? value : null
  } catch {
    return null
  }
}

export function writeStoredConsent(consent: ConsentState): boolean {
  try {
    const storage = getStorage()
    if (!storage) return false
    storage.setItem(CONSENT_KEY, consent)
    return true
  } catch {
    return false
  }
}
