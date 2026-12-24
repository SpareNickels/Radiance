# Writing a changelog entry

The changelog is `src/radiance-ui/src/content/changelog.md`. The app reads it twice: the **What's new** dialog shows the newest
entry once per device after an update, and Settings, About, What's new shows every entry. The newest heading also sets the
version the app reports, so add the next version's heading before a release (a dev build is `<top version>-dev.<timestamp>`).

## Shape of an entry

```markdown
## v0.11.0 - Month D, YYYY

### Summary
One to three sentences. The pitch for someone who will read nothing else.

### New
- **Module or feature**: One line saying what it is.
  - Optional detail, one idea per bullet.

### Improved
- **Module or feature**: One line saying what is better now.

### Fixed
- **Module or feature**: One line saying what was wrong and that it no longer is.

### Other
- Anything that is not a feature, such as spelling or behind-the-scenes changes. Leave this out when empty.
```

## Rules

- **Summary first, and short.** It is shown on its own in the dialog. Write it last. Do not repeat it as a separate intro.
- **Categories in this order**, and leave out any that are empty: New, Improved, Fixed, Other.
  - **New:** something a person could not do before (a module, a mode, an option).
  - **Improved:** something that existed and now works better or looks different.
  - **Fixed:** a bug. If a feature entry mentions a fix, move the fix here.
- **One line per item**, starting with the bold name as it appears in the app, then a colon. Skim the bold names and you know what changed.
- **Details are nested bullets** (two spaces, then "- "), one level only. The dialog hides them until "Show details" is pressed,
  so the one-liner must make sense on its own.
- Write for someone using the app, not for someone reading the code. Keep settings and file names in `code` only when a
  person would type them (for example `Eibi:Enabled=false`).
- US spelling. No promises about what is coming.

## Where it shows

- The dialog shows the heading's version and date, the Summary in a box, then the categories with details hidden.
- A device that ticks "Don't show this after updates" stops seeing it; the toggle in Settings, About brings it back.
- Dev builds do not trigger the dialog again, because the key is the changelog version, not the build.
