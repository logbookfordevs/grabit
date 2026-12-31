![grabit — Links or files in, just the part you need out. A file ferry carries an MP3, a video, subtitles and a contact sheet; the MP3 says, “I used to be a URL.”](assets/readme-banner.svg)

# grabit

Get media from a link or a file, for people and their agents: MP3 or video,
precise sections, transcripts and frames, always timed against the original.
Built on [yt-dlp](https://github.com/yt-dlp/yt-dlp) and `ffmpeg`, for YouTube, X
and the other sites yt-dlp supports.

Run it with a link when you know what you want, or with no arguments for a
guided flow.

| You want | Run |
| --- | --- |
| The audio as MP3 | `grabit URL` |
| The video, playable anywhere | `grabit URL --mp4` |
| Only 1:30 to 2:05 | `grabit URL --section 1:30-2:05` |
| What is said, as SRT | `grabit URL --transcript` |
| Just the site's captions | `grabit URL --captions-only` |
| A glance at the whole video | `grabit URL --sheet` |
| Every detail of a moment | `grabit URL --section 3-4 --frames 15 --sheet` |
| When something on screen changes | `grabit clip.mp4 --frames changes --crop 0,75%,100%,25%` |
| Details before downloading | `grabit URL --info` |
| One result a script can read | add `--json` |

### See a video without watching it

```bash
grabit "https://www.youtube.com/watch?v=aqz-KE-bpKQ" --sheet --section 1:00-2:55 --frames 0.05
```

![Contact sheet of six stills from Big Buck Bunny, each labeled with its time in the original video](assets/sheet-example.jpg)

<sub>Stills from <a href="https://peach.blender.org/">Big Buck Bunny</a>, © Blender Foundation, <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>.</sub>

## Requirements

- Node 18+
- `yt-dlp` on PATH
- `ffmpeg` on PATH (required for audio extraction, merging video and audio, sections and frames)
- For `--transcript` without site captions: `whisper-cli` (`brew install whisper-cpp`) and a model: `grabit models install large-v3-turbo` (about 1.6 GB; `base` is about 150 MB). Models go in `~/.local/share/whisper/models`, shared with other whisper.cpp tools; grabit uses the largest one there, or the one in `GRABIT_WHISPER_MODEL`. `grabit models list` shows them, plus the recommended ones you could install. Any other model in the whisper.cpp repository works by name.

`grabit setup` installs the tools with Homebrew, or on Linux with `apt`, `dnf`,
`pacman`, `zypper` or `apk`. On Debian and Ubuntu it downloads the official
`yt-dlp` to `~/.local/bin`, since the packaged one is too old for most sites.
Outside Homebrew and Alpine, install [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
yourself if you want local transcripts.

## Install

```bash
npm install -g @logbookfordevs/grabit
grabit setup                      # installs what's missing, asking first
```

Then:

```bash
grabit                         # Guided flow
grabit "https://www.youtube.com/watch?v=VIDEO_ID"  # MP3
grabit "https://x.com/jh3yy/status/2102885700979048558/video/1" --video
grabit "URL" --video -o .       # Save to the current directory instead
```

Downloads save to `~/Downloads` by default. Use `-o` to choose another
directory. Works on macOS and Linux; Windows is untested.

### From source

```bash
git clone https://github.com/logbookfordevs/grabit.git
cd grabit
npm link
npm test
```

`npm link` points the `grabit` command at this checkout, so code changes apply
immediately. Keep the folder in place, and run `npm link` again if you switch
Node versions with NVM.

## Usage

Options:

- `--video` Download video with yt-dlp's best-available selection instead of extracting MP3
- `--mp4` Video as H.264/AAC MP4 that plays anywhere, converting when needed (implies `--video`)
- `--sheet` A contact sheet with the time under each still, left to right, top to bottom. Alone, it spreads up to 36 stills over the whole video or `--section`; with `--frames`, it lays all of those out, 36 per sheet
- `--crop X,Y,W,H` and `--zoom FACTOR` Keep only that area (pixels or percentages: `0,75%,100%,25%` is the bottom quarter), or enlarge it. With `--frames` or `--sheet` they apply to the stills; without it, `--video` saves a `<name> crop.mp4` copy
- `grabit setup` Install what's missing (`yt-dlp`, `ffmpeg`, and where the package manager has it, `whisper-cpp`), asking before each one. `--yes` installs what's required without asking, and `--yes --all` adds the optional ones. Outside a terminal and without `--yes`, it only shows what it would do. It doesn't download a whisper model: pick one with `grabit models list` and `grabit models install <name>`
- `grabit doctor` Check that yt-dlp, ffmpeg and whisper are there, with the command for whatever is missing
- `grabit update` Update grabit from npm. A source checkout or another package manager gets the command to run instead. yt-dlp is updated separately
- `-v, --version` Show the installed version
- `--max-res N` Prefer a link's video no larger than N (`720`, `1080`; the shorter side for vertical video). The file is named `(max 720p)`. It is a preference, so a video without that size still downloads. When the video is only fetched to be looked at, the default is 720 for `--sheet` on its own and 1080 with `--frames`; add `--video` to keep full quality
- `-o, --output` Output directory, created if missing (default: `~/Downloads`)
- `--section START-END` Download only that part, cut precisely (`1:30-2:05`, `90-125`, `1:30-` to the end). The range goes into the file name as `(1m30s-2m05s)`, so clips never collide with the full download
- `--transcript` Save an SRT next to the media: the site's captions in the video's language, else local whisper. When the site doesn't say the language, grabit hears it from the audio first
- `--captions-only` Just the site's captions, no media (links only). If the video doesn't say its language, grabit hears a short sample to pick it (the audio is discarded); without whisper, the error lists the ones it found for `--lang`
- `--info` Title, duration, size and caption languages of a link or file, saving nothing
- `--lang CODE` Language for captions and whisper, like `en` or `pt` (default: the video's own)
- `--frames FPS` Save JPG stills, FPS per second of video (15 on a 4s section = 60), in `<name> frames/`, each named by its real time in the original (`t000090.533.jpg`)
- `--frames changes` Only the first still and the moments where the picture changes most, up to 12. Best on a short `--section` or with `--crop` on the spot to watch; slow, continuous movement has no single moment to find
- `--json` Print one JSON result and nothing else on stdout (see below)
- `--cookies-from-browser` Use browser cookies to fix 403s or sign-in walls (e.g., `chrome`)
- `--playlist` Allow playlist download (default: single item)
- `--no-open` Don't open the output folder when the download finishes
- `-i, --interactive` Start the guided flow
- `-h, --help` Show help
- `-- ...` Pass everything after `--` straight to yt-dlp; it wins over grabit's defaults

Outside a terminal (scripts, agents, servers) grabit never prompts, opens no
folder and hides the progress bar.

### Links or local files

Pass a file path instead of a link and grabit works on that file without
downloading anything. With `--section` it writes the cut clip to the output
folder (`--video` keeps the picture); without it, the source file is used as is.
With `--frames`, `--sheet` or `--transcript`, no clip is saved unless you add `--video`.

A name that is already taken by something else is left alone: a link's file gets
its id, like `Title (abc123).mp4`, and local results get a number, like
`clip (2).srt`. grabit keeps a list of what it saved in `~/.cache/grabit`.

```bash
grabit ~/Movies/reference.mp4 --section 1:30-1:40 --frames 12 --transcript --json
```

Transcript times and frame names always use the original media's clock: a
cue at `00:01:32,000` is 1:32 into the source, even inside a 1:30 section.

### For scripts and agents

How does it compare with calling yt-dlp, ffmpeg and whisper directly? See the
[agent-friendliness report](docs/agent-friendly/index.html) (in Portuguese; open
it in a browser).

```bash
grabit "URL" --json
# {"ok":true,"kind":"audio","files":[{"file":"/Users/me/Downloads/Song.mp3","title":"Song","duration":212.04,"source_duration":212,"codecs":["mp3"],"bytes":5091234,"id":"abc","url":"https://...","site":"youtube"}]}

grabit "URL" --json --section 1:00-1:30
# files[0]: {"file":".../Song (1m00s-1m30s).mp3","duration":30,"source_duration":212,"section":{"start":60,"end":90},...}

grabit "URL" --json --section 1:30-1:40 --transcript --frames 2
# adds "transcript":{"file":".../Song (1m30s-1m40s).srt","source":"captions","language":"en","cues":4}
#  and "frames":{"dir":".../Song (1m30s-1m40s) frames","count":20,"fps":2,"first":90,"last":99.533}

grabit "URL" --json
# {"ok":false,"error":"[youtube] abc: HTTP Error 403: Forbidden","hint":"Retry with --cookies-from-browser chrome; ..."}
```

```bash
grabit clip.mp4 --sheet                  # overview: one sheet of the whole video
grabit clip.mp4 --section 3-4 --frames 15 --crop 0,400,1280,200 --sheet --json
# adds "sheets":[{"file":".../clip (0m03s-0m04s) sheet.jpg","columns":2,"rows":8,"times":[3,3.067,...]}]
```

- `sheets[].times` lists each cell's time, row by row.
- Video entries in `files` carry `width` and `height`, the size of that file. Percentages in `--crop` work whatever the size.
- `note` warns when you analyze a saved clip, whose times start again at 0. Clips grabit cuts carry their origin in the file's `comment` tag, so renaming them is fine.
- `warning` flags something to double-check: a language whisper wasn't sure about, no clear speech, an empty transcript.
- `duration` is the downloaded file's length; `source_duration` is the original media's.
- `transcript.source` is `captions`, `auto-captions` or `whisper`, plus
  `language_detected_by: "whisper"` when grabit had to hear the language itself
  (with `captions`, the text is still the site's).
- Frames are the first real frame in each `1/FPS` slot, so their names carry the
  frame's actual time rather than an evenly spaced guess.
- File names never contain `[`, `]`, `*` or `?`, so glob patterns like
  `ffmpeg -pattern_type glob -i "<frames dir>/*.jpg"` work; the JSON `title`
  keeps the original.

For filters or analyses grabit doesn't have, run ffmpeg on the saved file.

Anything yt-dlp can do is still reachable through `--`:

```bash
grabit "URL" --video --json -- -f "bv*[height<=720]+ba" --embed-subs
grabit "URL" --json -- --embed-thumbnail --embed-metadata
```

Examples:

```bash
grabit "https://youtu.be/0FImV3UALP4" --cookies-from-browser chrome
grabit "https://x.com/jh3yy/status/2102885700979048558/video/1" --video
grabit "URL" --captions-only --lang en
```

Without `--video`, downloads produce MP3. Video output uses the container
selected by yt-dlp (such as MP4 or WebM); add `--mp4` for an H.264/AAC MP4 that
plays anywhere. Use `--interactive --video` to preselect video in the guided flow.

## Releasing

```bash
npm version patch   # or minor / major: bumps package.json, commits and tags vX.Y.Z
git push --follow-tags
```

The tag starts the Publish workflow: it runs the tests on Linux with ffmpeg,
checks the tag matches `package.json`, and publishes to npm through trusted
publishing (no npm token is stored anywhere). Run it by hand from the Actions
tab for a dry run that publishes nothing.

## Logbook for Devs

A tool from the [Logbook for Devs](https://logbookfordevs.com/)

Charting the technical seas, one commit at a time.

Transcripts use the [Silero VAD](https://github.com/snakers4/silero-vad) voice
detector (MIT), included in `assets/vad`.

Support the work:

- [Buy me a coffee on Ko-fi](https://ko-fi.com/logbookfordevs?amount=5)
- [Buy me lunch on Ko-fi](https://ko-fi.com/logbookfordevs?amount=15)
- [Buy me dinner on Ko-fi](https://ko-fi.com/logbookfordevs?amount=30)
- [Ko-fi](https://ko-fi.com/logbookfordevs)
- [Buy Me a Coffee](https://buymeacoffee.com/logbookfordevs)
