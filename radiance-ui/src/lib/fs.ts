/** Font size that follows the user's text-size settings (see settingsStore). Use instead of a bare px number. */
export const fs = (px: number) => `max(var(--fs-floor), calc(${px}px * var(--ts)))`
