# Changelog

## Next Release

### Added

- `--max-res 720` limits how large a video is downloaded. The limit goes into the file name, like `(max 720p)`, so a later full download isn't skipped.
- `--crop` takes percentages, like `0,75%,100%,25%` for the bottom quarter.
- Clips remember where they were cut from, so analyzing one says so even after it is renamed.

### Changed

- `--sheet` on its own now downloads a link at up to 720p, since it shrinks every still anyway. Add `--video` or `--max-res` to choose otherwise.
- When grabit has to hear the language, it listens to the middle instead of the start, and adds a `warning` if whisper isn't sure.
- A whisper transcript without `--lang` now reports the language it heard instead of `auto`.

## 1.1.1 - 2026-12-29

### Added

- `grabit doctor` checks yt-dlp, ffmpeg, ffprobe, whisper and its model, and says how to install what is missing.
- A video downloaded without ffmpeg now comes with a `warning` instead of passing as a normal success.
- `-v` / `--version` shows the installed version.
- `grabit update` installs the latest release with npm when npm installed grabit, and otherwise says what to run. It also reminds you to update yt-dlp when downloads fail.

### Fixed

- Sections shorter than a second apart, like 2-2.4 and 2.5-2.9, no longer share a file name and overwrite each other.
- A `--section` that starts past the end now says how long the video is.
- A missing `ffprobe` is reported as such, not as an unreadable file.
- `section.end` in `--json` no longer runs past the end of the video.

## 1.1.0 - 2026-12-29

### Added

- `grabit models install <name>` downloads a whisper.cpp model into the shared folder, resuming interrupted downloads and checking the published checksum. `grabit models list` shows what's installed, which one is used and which recommended models you could add. Errors about a missing model now point here.
- `--info` reports the title, duration, size and caption languages of a link or file without saving anything.
- `--json` reports `width` and `height` for video files, and a `note` when the file being analyzed is a saved clip whose times start at 0.
- Options also accept `--name=value`, and a mistyped option gets a hint.
- `--sheet` makes a contact sheet with the time under each still: alone, an overview of the whole video or `--section`; with `--frames`, every one of those stills, 36 per sheet.
- `--crop X,Y,W,H` and `--zoom FACTOR` cut out and enlarge part of the picture: the stills with `--frames` or `--sheet`, or a `crop.mp4` copy with `--video`.

### Changed

- `--captions-only` on a video that doesn't state its language now hears a short sample with whisper and fetches the matching captions, instead of stopping with an error.

### Fixed

- `--help` no longer prints color codes when its output isn't a terminal.
- When whisper has no model but the site has captions, the error now offers `--lang` as well as downloading one.
- Failed runs no longer leave their temporary folder behind.

## 1.0.1 - 2026-12-28

### Fixed

- Local WebM files with no duration in their header, such as browser recordings, are no longer rejected. The duration is read from the packet timestamps.
- The "not a media file" error only suggests installing ffmpeg when `ffprobe` is missing.

## 1.0.0 - 2026-12-23

First release on npm as `@logbookfordevs/grabit`: MP3 or video from a link or local file, `--section` clips, transcripts, frames and `--json` output.
