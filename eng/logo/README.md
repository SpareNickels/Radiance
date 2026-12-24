# Logo artwork

- `build.mjs`: builds the icons and the in-app geometry from the artwork.
- `logo.af`: the Affinity working file.
- `logo.svg`: its export, and the input to the build.
- `logo-parts.svg`: generated. The geometry the app draws, as layers: the mark, the three cutouts and the solid silhouette.

## Changing the logo

1. Edit `logo.af` and export it over `logo.svg`.
2. From the repo root, run `node eng/logo/build.mjs` (first time only: `npm install` in `eng/logo`).
3. Check the diff and look at the app.

The color comes from `--accent` in `src/radiance-ui/src/index.css`, not from the artwork, so rerun the build if it changes.
