# Signal analysis test recordings

`src/radiance-ui/scripts/analysis-corpus.mts` runs the classifier (the module behind **Signal analysis**) over a folder of
recordings and reports how often its top guess is right. It feeds each clip through the same feature extraction,
classifier and smoothing the app uses, repeating short clips out to 75 seconds and scoring after the first 30.

```powershell
cd src/radiance-ui
node scripts/analysis-corpus.mts <folder> --verbose
```

The folder holds 16-bit mono WAV files named `<kind>__<name>.wav`, where kind is `ft8`, `ft4`, `cw`, `rtty`, `psk`,
`picture`, `fax`, `time`, `voice`, `carrier` or `noise`. The recordings are not in the repository.

## Where the recordings came from (December 2026)

- **FT8 and FT4:** the WSJT-X sample files at https://sourceforge.net/projects/wsjt/files/samples/ (three FT8, one FT4).
- **CW, RTTY, PSK31, fax, SSTV, time signals:** audio samples on the Signal Identification Wiki, https://www.sigidwiki.com
  (file names show the mode; converted to 12 kHz mono with `ffmpeg`).
- **Voice:** speech made with Windows text-to-speech, band-limited to 300-2700 Hz, with and without added noise.
  Synthetic: real speech was not available as a public sample.
- **Noise:** white, pink and brown noise through SSB, AM and CW-width filters (made with `ffmpeg`).

## Results at v0.10.0

47 clips. The top guess was right in 70% of the seconds scored, and in the top three 74% of the time.

| Kind | Clips | Top guess right | Notes |
|---|---|---|---|
| noise | 4 | 100% | |
| FT8 | 3 | 88% | |
| CW | 4 | 87% | one dense multi-station clip is mixed up with voice |
| time signals | 5 | 77% | |
| RTTY | 8 | 74% | 6 of 8 clips solid; the two misses are unusual recordings |
| voice | 5 | 74% | synthetic speech; the one real recording is mostly noise |
| PSK31 | 6 | 66% | weaker signals are read as noise |
| picture (SSTV) | 6 | 64% | |
| weather fax | 5 | 24% | one clip right; SSTV and fax are not told apart |
| FT4 | 1 | 0% | a very weak recording; the signal never stood out of the noise |

These recordings were also used to tune the thresholds, so the numbers are better than what a fresh recording would
get. The clips are short and often unusual, so treat this as a regression check and a rough guide, not a measure of
accuracy on the air.
