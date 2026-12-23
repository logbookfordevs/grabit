![grabit — Links in. Files out. A file ferry delivers audio and video to Downloads; an MP3 passenger says, “I used to be a URL.”](assets/readme-banner.svg)

# grabit

Friendly CLI wrapper around `yt-dlp` to extract MP3 or download videos from YouTube, X, and other sites supported by yt-dlp.

Run it with a URL when you already know what you want, or run it with no
arguments for a guided flow.

## Requirements

- Node 18+
- `yt-dlp` on PATH
- `ffmpeg` on PATH (required for audio extraction and merging separate video/audio streams)

## Install

Install dependencies:

```
npm install
```

Then run:

```
node cli.js
```

The interactive flow asks for the URL, audio or video format, output folder, playlist behavior,
browser cookies, and confirmation before starting the download.

If you already have the URL:

```
node cli.js "https://www.youtube.com/watch?v=VIDEO_ID"
```

### Make the CLI available from any directory

Run this once from the project folder:

```
npm link
```

You can then use `grabit` from any directory in your terminal:

```bash
grabit                         # Guided flow
grabit "https://www.youtube.com/watch?v=VIDEO_ID"  # MP3
grabit "https://x.com/jh3yy/status/2102885700979048558/video/1" --video
grabit "URL" --video -o .       # Save to the current directory instead
```

`ytmp3` still works as an alias for `grabit`.

Downloads save to `~/Downloads` by default. Use `-o` to choose another existing
directory.

`npm link` links the command to this checkout, so code changes apply immediately.
Keep the project folder in place. If you use NVM and switch Node versions, run
`npm link` again from the project folder for that version.

## Usage

Options:

- `--video` Download video with yt-dlp's best-available selection instead of extracting MP3
- `--mp4` Video as H.264/AAC MP4 that plays anywhere (implies `--video`)
- `-o, --output` Output directory (default: `~/Downloads`)
- `--json` Print one JSON result and nothing else on stdout (see below)
- `--cookies-from-browser` Use browser cookies to fix 403s or sign-in walls (e.g., `chrome`)
- `--playlist` Allow playlist download (default: single item)
- `--no-open` Don't open the output folder when the download finishes
- `-i, --interactive` Start the guided flow
- `-h, --help` Show help
- `-- ...` Pass everything after `--` straight to yt-dlp; it wins over grabit's defaults

Outside a terminal (scripts, agents, servers) grabit never prompts, opens no
folder and hides the progress bar.

### For scripts and agents

```bash
grabit "URL" --json
# {"ok":true,"kind":"audio","files":[{"file":"/Users/me/Downloads/Song.mp3","title":"Song","duration":212,"bytes":5091234,"id":"abc","url":"https://...","site":"youtube"}]}

grabit "URL" --json
# {"ok":false,"error":"[youtube] abc: HTTP Error 403: Forbidden","hint":"Retry with --cookies-from-browser chrome; ..."}
```

Anything yt-dlp can do is still reachable through `--`:

```bash
grabit "URL" --video --json -- -f "bv*[height<=720]+ba" --embed-subs
grabit "URL" --json -- --download-sections "*1:00-2:00"
```

Examples:

```
node cli.js "https://youtu.be/0FImV3UALP4" --cookies-from-browser chrome
```

Download an X video:

```
node cli.js "https://x.com/jh3yy/status/2102885700979048558/video/1" --video
```

Without `--video`, downloads still produce MP3. Video output uses the container
selected by yt-dlp (such as MP4 or WebM), without forced conversion. Use
`--interactive --video` to preselect video in the guided flow.

Run tests:

```
npm test
```

## Install yt-dlp

macOS (Homebrew):

```
brew install yt-dlp ffmpeg
```

If you prefer a standalone binary (no Python), you can download the yt-dlp release binary and put it on PATH.

## Logbook for Devs

A tool from the [Logbook for Devs](https://logbookfordevs.com/)

Charting the technical seas, one commit at a time.

Support the work:

- [Buy me a coffee on Ko-fi](https://ko-fi.com/logbookfordevs?amount=5)
- [Buy me lunch on Ko-fi](https://ko-fi.com/logbookfordevs?amount=15)
- [Buy me dinner on Ko-fi](https://ko-fi.com/logbookfordevs?amount=30)
- [Ko-fi](https://ko-fi.com/logbookfordevs)
- [Buy Me a Coffee](https://buymeacoffee.com/logbookfordevs)
