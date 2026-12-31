# Changelog

## Next Release

- grabit has a website, at [grabit.logbookfordevs.com](https://grabit.logbookfordevs.com): cut a scene in the browser and copy the command that does the same.

## 1.3.0 - 2026-12-31

### Added

- `grabit setup` installs what's missing (`yt-dlp`, `ffmpeg`, and optionally `whisper-cpp`) asking before each one, with Homebrew or on Linux with apt, dnf, pacman, zypper or apk. `--yes` installs what's required without asking, `--all` adds the optional ones. Whisper models stay your choice: it points you to `grabit models list`.
- Linux support: cuts and `--mp4` work with the ffmpeg of Fedora and openSUSE, which has no libx264, and without deno yt-dlp uses Node for YouTube.

### Changed

- `grabit update` says to try again in a few minutes when a version was just released and npm can't deliver it yet.
- Releases reach npm from a job that only publishes: tests and system packages run separately, without permission to publish.
- The README has a new banner, a table of what you can do and a real contact sheet example.
- The publishing workflow uses the latest major versions of GitHub's checkout and Node setup actions.

## 1.2.0 - 2026-12-29

### Added

- `--max-res 720` limits how large a video is downloaded. The limit goes into the file name, like `(max 720p)`.
- `--frames changes` saves the first still and the moments where the picture changes most, up to 12. With `--crop` it watches one spot, like a label or a counter.
- `files[]` lists each file's `codecs`, and whisper transcripts name the `model` that made them.
- `--crop` takes percentages, like `0,75%,100%,25%` for the bottom quarter.
- Clips remember where they were cut from, so analyzing one says so even after it is renamed.
- Whisper transcripts follow the speech: each stretch between pauses is heard at its own time, instead of one cue stretched over the silence, and cues are short enough to find a phrase by its time. The small voice detector comes with grabit; it needs a whisper-cpp that has `whisper-vad-speech-segments`, which `grabit doctor` checks.
- A `warning` when whisper isn't sure of the language, when no clear speech was found, and when a transcript comes out empty.

### Changed

- Downloads made only to look at are no longer 4K: up to 720p for `--sheet` on its own, up to 1080p with `--frames`. Add `--video` for full quality, or set `--max-res`.
- `--section` with `--frames`, `--sheet` or `--transcript` on a local file no longer leaves a cut clip behind. Add `--video` to get one.
- `-o` creates the folder when it doesn't exist.
- `--mp4` converts to H.264/AAC when the site or the local file has something else, instead of returning it as is.
- When grabit has to hear the language, it listens to the middle of the speech instead of the start, and reports the language it heard instead of `auto`.
- Captions that cross the edge of a `--section` are trimmed to it.

### Fixed

- Two links with the same title no longer share a file: the second used to come back as a success with the first one's video. It now gets the link's id in its name. A file that grabit has no record of, such as one saved by an older version, is treated the same way.
- Files grabit didn't make, like a subtitle edited by hand, are never overwritten, and a cut that fails no longer empties an existing file.
- Stills taken at the video's own frame rate no longer skip frames, and stills of a local section carry their exact time.
- A `--section` past the end is an error even when the site doesn't state the duration.
- The same caption said twice with a pause between is no longer merged into one long cue.
- Options after `--`, like headers, also apply to `--info` and captions.
- Songs with cover art are no longer treated as video.
- File and folder names with `%`, and options missing their value, no longer cause confusing errors.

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
