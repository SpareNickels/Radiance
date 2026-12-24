import aboutText from '../content/about.md?raw'
import changelogText from '../content/changelog.md?raw'

// The About and What's new text lives in src/content/*.md. Edit those files and the app picks the
// change up on the next build; nothing here needs touching.

export const ABOUT = aboutText
export const CHANGELOG = changelogText

/** The newest version in the changelog, e.g. "v0.4.0". A heading like "Unreleased" is not a version. */
export const APP_VERSION = changelogText.match(/^##\s+(v\d[\w.]*)/m)?.[1] ?? ''
