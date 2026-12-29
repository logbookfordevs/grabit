# Changelog

## Next Release

## 1.0.1 - 2026-12-28

### Fixed

- Local WebM files with no duration in their header, such as browser recordings, are no longer rejected. The duration is read from the packet timestamps.
- The "not a media file" error only suggests installing ffmpeg when `ffprobe` is missing.

## 1.0.0 - 2026-12-23

First release on npm as `@logbookfordevs/grabit`: MP3 or video from a link or local file, `--section` clips, transcripts, frames and `--json` output.
