# Changelog

## Next Release

### Added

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
- The suggested `curl` command for a whisper model now creates the models folder.
- Failed runs no longer leave their temporary folder behind.

## 1.0.1 - 2026-12-28

### Fixed

- Local WebM files with no duration in their header, such as browser recordings, are no longer rejected. The duration is read from the packet timestamps.
- The "not a media file" error only suggests installing ffmpeg when `ffprobe` is missing.

## 1.0.0 - 2026-12-23

First release on npm as `@logbookfordevs/grabit`: MP3 or video from a link or local file, `--section` clips, transcripts, frames and `--json` output.
