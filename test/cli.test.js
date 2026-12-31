const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { buildYtDlpArgs, explainFailure, formatSummary, getOpenCommand, parseArgs, parseSection, theme } = require("../cli");
const { pickCaptions } = require("../lib/transcript");

const CLI = path.join(__dirname, "..", "cli.js");

const FAKE_YTDLP = `#!/usr/bin/env node
const fs = require("fs");
const argv = process.argv.slice(2);
if (argv[0] === "--version" || argv[0] === "--help") process.exit(0);
const cfg = JSON.parse(process.env.FAKE_YTDLP || "{}");
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(argv) + "\\n");
if (cfg.stderr) process.stderr.write(cfg.stderr);
if (cfg.exit) process.exit(cfg.exit);
if (argv.includes("-J")) { process.stdout.write(JSON.stringify(cfg.meta || {})); process.exit(0); }
const subtitle = argv.find((arg) => arg.startsWith("subtitle:"));
if (subtitle && cfg.captions) {
  const lang = argv[argv.indexOf("--sub-langs") + 1];
  fs.writeFileSync(subtitle.slice("subtitle:".length).replace("%(ext)s", lang + ".srt"), cfg.captions);
}
if (!argv.includes("--skip-download") && cfg.media) {
  // Like yt-dlp: the template's extra parts reach the name, and an existing file is left alone.
  const extra = (/%\\(title\\)s( \\(%\\(id\\)s.*?\\))/.exec(argv[argv.indexOf("-o") + 1]) || ["", ""])[1].replace("%(id)s", (cfg.info || {}).id);
  cfg.media.to = cfg.media.to.replace(/(\\.\\w+)$/, extra + "$1");
  const skip = cfg.keepsExisting && fs.existsSync(cfg.media.to);
  if (!skip && cfg.media.from) fs.copyFileSync(cfg.media.from, cfg.media.to);
  if (!skip && !cfg.media.from) fs.writeFileSync(cfg.media.to, "mp3");
  const i = argv.indexOf("--print-to-file");
  if (i !== -1) fs.appendFileSync(argv[i + 2], JSON.stringify({ ...cfg.info, filepath: cfg.media.to }) + "\\n");
}
`;

const FAKE_WHISPER = `#!/usr/bin/env node
const fs = require("fs");
const argv = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(["whisper-cli", ...argv]) + "\\n");
if (argv.includes("--help")) process.exit(0);
if (argv.includes("-dl")) { process.stderr.write("whisper_full_with_state: auto-detected language: en (p = " + (process.env.FAKE_P || "0.98") + ")\\n"); process.exit(0); }
argv.forEach((arg, i) => {
  if (argv[i - 1] === "-of") fs.writeFileSync(arg + ".srt", "1\\n00:00:01,000 --> 00:00:02,000\\nhello from whisper\\n");
});
`;

const FAKE_VAD = `#!/bin/sh
[ -n "$FAKE_SPEECH" ] || exit 1
echo "$FAKE_SPEECH"
`;

function hasFfmpeg() {
  return spawnSync("ffmpeg", ["-version"]).status === 0;
}

function makeRamp(file) {
  const ramp = "color=black:s=64x48:r=10:d=4,geq=lum='T*55':cb=128:cr=128";
  const res = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", ramp, "-f", "lavfi", "-i", "sine=d=4", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file]);
  assert.equal(res.status, 0, String(res.stderr));
  return file;
}

function meanLuma(jpg) {
  const res = spawnSync("ffmpeg", ["-v", "info", "-i", jpg, "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-f", "null", "-"], { encoding: "utf8" });
  return Number(/YAVG=([\d.]+)/.exec(res.stderr)[1]);
}

function stillAt(video, seconds, jpg) {
  spawnSync("ffmpeg", ["-v", "error", "-y", "-ss", String(seconds), "-i", video, "-frames:v", "1", "-q:v", "3", jpg]);
  return jpg;
}

function withSandbox(fake, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grabit-test-"));
  const bin = path.join(dir, "bin");
  const out = path.join(dir, "out");
  const log = path.join(dir, "calls.log");
  const model = path.join(dir, "ggml-test.bin");
  fs.mkdirSync(bin);
  fs.mkdirSync(out);
  fs.writeFileSync(model, "");
  fs.writeFileSync(path.join(bin, "yt-dlp"), FAKE_YTDLP, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "whisper-cli"), FAKE_WHISPER, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "whisper-vad-speech-segments"), FAKE_VAD, { mode: 0o755 });
  if (fake.stubProbe) {
    fs.writeFileSync(path.join(bin, "ffprobe"), "#!/bin/sh\necho 7.000000\n", { mode: 0o755 });
  }

  const resolve = (value) => JSON.parse(JSON.stringify(value).replaceAll("$OUT", out).replaceAll("$DIR", dir));
  try {
    return run({
      dir,
      out,
      calls: () => fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)),
      grabit: (...argv) =>
        spawnSync(process.execPath, [CLI, ...argv], {
          encoding: "utf8",
          env: {
            ...process.env,
            XDG_CACHE_HOME: path.join(dir, "cache"),
            FAKE_P: fake.confidence ?? "",
            FAKE_SPEECH: fake.speech ?? "",
            PATH: `${bin}:${process.env.PATH}`,
            FAKE_YTDLP: JSON.stringify(resolve(fake)),
            FAKE_LOG: log,
            GRABIT_WHISPER_MODEL: fake.model ? resolve(fake.model) : model,
          },
        }),
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const SONG = {
  stubProbe: true,
  media: { to: "$OUT/Song.mp3" },
  info: { id: "abc", title: "Song", duration: 19, webpage_url: "https://youtu.be/abc", extractor: "youtube" },
};

test("parseArgs keeps the existing direct URL flow", () => {
  const args = parseArgs([
    "node",
    "cli.js",
    "https://youtu.be/example",
    "-o",
    "downloads",
    "--cookies-from-browser",
    "chrome",
    "--playlist",
  ]);

  assert.deepEqual(args, {
    url: "https://youtu.be/example",
    output: "downloads",
    noPlaylist: false,
    cookiesFromBrowser: "chrome",
    help: false,
    interactive: false,
    video: false,
    mp4: false,
    json: false,
    open: null,
    passthrough: [],
    section: null,
    transcript: false,
    captionsOnly: false,
    frames: null,
    lang: null,
    crop: null,
    zoom: null,
    sheet: false,
    info: false,
    maxRes: null,
    keepVideo: false,
  });
});

test("--no-open disables opening the output folder", () => {
  assert.equal(parseArgs(["node", "cli.js", "https://youtu.be/example", "--no-open"]).open, false);
});

test("getOpenCommand picks the native file manager per platform", () => {
  assert.deepEqual(getOpenCommand("/tmp/music", "darwin"), { command: "open", args: ["/tmp/music"] });
  assert.deepEqual(getOpenCommand("C:\\music", "win32"), { command: "explorer", args: ["C:\\music"] });
  assert.deepEqual(getOpenCommand("/tmp/music", "linux"), { command: "xdg-open", args: ["/tmp/music"] });
});

test("parseArgs supports explicit interactive mode", () => {
  const args = parseArgs(["node", "cli.js", "--interactive"]);

  assert.equal(args.interactive, true);
  assert.equal(args.url, null);
});

test("--video works before or after an X URL and in guided mode", () => {
  const url = "https://x.com/jh3yy/status/2102885700979048558/video/1";

  for (const flags of [["--video", url], [url, "--video"]]) {
    const args = parseArgs(["node", "cli.js", ...flags]);
    assert.equal(args.video, true);
    assert.equal(args.url, url);
  }

  const args = parseArgs(["node", "cli.js", "--interactive", "--video"]);
  assert.equal(args.video, true);
  assert.equal(args.interactive, true);
});

test("video downloads preserve the URL and options without audio extraction", () => {
  const url = "https://x.com/jh3yy/status/2102885700979048558/video/1";
  const args = buildYtDlpArgs({
    url,
    outputDir: "/tmp/videos",
    noPlaylist: true,
    cookiesFromBrowser: "chrome",
    video: true,
  });

  assert.deepEqual(args, [
    "-o", "/tmp/videos/%(title)s.%(ext)s",
    "--replace-in-metadata", "title", "[\\[\\]*?]", "_",
    "--no-playlist", "--cookies-from-browser", "chrome", url,
  ]);
});

test("summary displays the selected download format", () => {
  const download = { url: "https://x.com/example/status/123", outputDir: "/tmp" };
  assert.match(formatSummary(download, { color: false }), /Format: Audio \(MP3\)/);
  assert.match(formatSummary({ ...download, video: true }, { color: false }), /Format: Video \(best available\)/);
});

test("buildYtDlpArgs converts a prompt result into yt-dlp arguments", () => {
  const args = buildYtDlpArgs({
    url: "https://youtu.be/example",
    outputDir: "/tmp/music",
    noPlaylist: true,
    cookiesFromBrowser: "chrome",
  });

  assert.deepEqual(args, [
    "-x",
    "--audio-format",
    "mp3",
    "--audio-quality",
    "0",
    "-o",
    "/tmp/music/%(title)s.%(ext)s",
    "--replace-in-metadata", "title", "[\\[\\]*?]", "_",
    "--no-playlist",
    "--cookies-from-browser",
    "chrome",
    "https://youtu.be/example",
  ]);
});

test("formatSummary uses the Logbook-inspired CLI theme", () => {
  const summary = formatSummary(
    {
      url: "https://youtu.be/example",
      outputDir: "/tmp/music",
      createOutput: true,
      allowPlaylist: false,
      cookieBrowser: "chrome",
    },
    { color: true }
  );

  assert.match(summary, /\x1b\[38;5;180m/);
  assert.match(summary, /Voyage plan/);
  assert.match(summary, /single video only/);
  assert.match(summary, /chrome/);
});

test("theme can render plain output when color is disabled", () => {
  assert.equal(theme.label("URL", { color: false }), "URL");
  assert.equal(theme.value("https://youtu.be/example", { color: false }), "https://youtu.be/example");
});

test("--json prints only a JSON result with the downloaded file", () => {
  withSandbox(SONG, ({ out, grabit }) => {
    const res = grabit("https://youtu.be/abc", "-o", out, "--json");

    assert.equal(res.status, 0);
    assert.deepEqual(JSON.parse(res.stdout), {
      ok: true,
      kind: "audio",
      files: [{ file: path.join(out, "Song.mp3"), title: "Song", duration: 7, codecs: ["7.000000"], source_duration: 19, bytes: 3, id: "abc", url: "https://youtu.be/abc", site: "youtube" }],
    });
  });
});

test("--json reports yt-dlp failures as error and hint", () => {
  withSandbox({ stderr: "ERROR: [youtube] abc: HTTP Error 403: Forbidden\n", exit: 1 }, ({ out, grabit }) => {
    const res = grabit("https://youtu.be/abc", "-o", out, "--json");
    const result = JSON.parse(res.stdout);

    assert.equal(res.status, 1);
    assert.equal(result.ok, false);
    assert.equal(result.error, "[youtube] abc: HTTP Error 403: Forbidden");
    assert.match(result.hint, /--cookies-from-browser/);
  });
});

test("options after -- reach yt-dlp after grabit's defaults", () => {
  withSandbox(SONG, ({ out, grabit, calls }) => {
    grabit("https://youtu.be/abc", "-o", out, "--video", "--json", "--", "-f", "worst", "--embed-subs");

    assert.deepEqual(calls()[0].slice(-4), ["-f", "worst", "--embed-subs", "https://youtu.be/abc"]);
  });
});

test("outside a terminal grabit hides progress and never prompts", () => {
  withSandbox(SONG, ({ out, grabit, calls }) => {
    const res = grabit("https://youtu.be/abc", "-o", out);
    assert.equal(res.status, 0);
    assert.ok(calls()[0].includes("--no-progress"));
    assert.match(res.stdout, /saved: .*Song\.mp3/);

    const noUrl = grabit();
    assert.equal(noUrl.status, 1);
    assert.match(noUrl.stdout, /Usage: grabit/);
  });
});

test("--mp4 implies video and asks for H.264/AAC in an MP4", () => {
  const parsed = parseArgs(["node", "cli.js", "https://youtu.be/abc", "--mp4"]);
  assert.equal(parsed.video, true);

  const args = buildYtDlpArgs({ url: "https://youtu.be/abc", outputDir: "/tmp", noPlaylist: true, video: true, mp4: true });
  assert.deepEqual(args.slice(0, 6), ["-S", "vcodec:h264,res,acodec:aac", "--merge-output-format", "mp4", "--remux-video", "mp4"]);
});

test("explainFailure picks the last ERROR line and a matching hint", () => {
  const { error, hint } = explainFailure("WARNING: slow\nERROR: Unsupported URL: https://example.com\n");
  assert.equal(error, "Unsupported URL: https://example.com");
  assert.match(hint, /isn't supported/);
  assert.equal(explainFailure("something odd").hint, null);
});

test("parseSection accepts clock, seconds and open-ended ranges", () => {
  assert.deepEqual(parseSection("1:30-2:05"), { start: 90, end: 125 });
  assert.deepEqual(parseSection("90-125.5"), { start: 90, end: 125.5 });
  assert.deepEqual(parseSection("1:02:03-"), { start: 3723, end: null });
});

test("--section cuts precisely and names the file after the range", () => {
  const args = buildYtDlpArgs({ url: "u", outputDir: "/tmp", noPlaylist: true, section: { start: 90, end: 125 } });
  assert.ok(args.includes("/tmp/%(title)s (1m30s-2m05s).%(ext)s"));
  assert.deepEqual(args.slice(args.indexOf("--download-sections"), args.indexOf("--download-sections") + 3), ["--download-sections", "*90-125", "--force-keyframes-at-cuts"]);

  const openEnded = buildYtDlpArgs({ url: "u", outputDir: "/tmp", noPlaylist: true, section: { start: 3723, end: null } });
  assert.ok(openEnded.includes("/tmp/%(title)s (1h02m03s-end).%(ext)s"));
  assert.ok(openEnded.includes("*3723-inf"));
});

test("--json reports the requested section and rejects bad ranges as JSON", () => {
  withSandbox({ ...SONG, media: { to: "$OUT/clip.mp3" } }, ({ out, grabit }) => {
    const ok = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--json", "--section", "0:05-0:12").stdout);
    assert.deepEqual(ok.files[0].section, { start: 5, end: 12 });
    assert.equal(ok.files[0].duration, 7);

    const bad = grabit("https://youtu.be/abc", "-o", out, "--section", "12-5", "--json");
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stdout).ok, false);
  });
});

const CAPTIONS = [
  "1\n00:00:01,000 --> 00:00:03,000\nbefore the clip\n",
  "2\n00:00:05,500 --> 00:00:07,000\ninside the clip\n",
  "3\n00:00:07,000 --> 00:00:08,000\ninside the clip\n",
  "4\n00:00:13,000 --> 00:00:14,000\nafter the clip\n",
].join("\n");

test("--captions-only saves the site's captions for the section in original time, without media", () => {
  const fake = { meta: { id: "abc", title: "Zoo: day 1", language: "en", subtitles: { en: [{}] } }, captions: CAPTIONS };
  withSandbox(fake, ({ out, grabit, calls }) => {
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--captions-only", "--section", "5-12", "--json").stdout);

    assert.equal(result.kind, "captions");
    assert.deepEqual(result.files, []);
    assert.deepEqual(result.transcript, { file: path.join(out, "Zoo_ day 1 (0m05s-0m12s).srt"), source: "captions", language: "en", cues: 1 });
    assert.equal(fs.readFileSync(result.transcript.file, "utf8"), "1\n00:00:05,500 --> 00:00:08,000\ninside the clip\n");
    assert.ok(calls()[1].includes("--skip-download"));
  });
});

test("--captions-only explains when there are no captions to take", () => {
  withSandbox({ meta: { id: "abc", title: "Silent", language: "en" } }, ({ out, grabit }) => {
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--captions-only", "--json").stdout);

    assert.equal(result.ok, false);
    assert.equal(result.error, "this video has no captions");
    assert.match(result.hint, /--transcript/);
  });
});

test("--captions-only names the languages it found when the video doesn't say its own", () => {
  withSandbox({ meta: { id: "abc", title: "Zoo", subtitles: { en: [{}], de: [{}] } } }, ({ out, grabit }) => {
    const unsure = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--captions-only", "--json").stdout);
    assert.equal(unsure.error, "this video has captions in en, de but doesn't say which language it speaks");
    assert.match(unsure.hint, /--lang with one of: en, de/);

    const wrong = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--captions-only", "--lang", "fr", "--json").stdout);
    assert.equal(wrong.error, "no fr captions; this video has captions in en, de");
  });
});

test("--transcript hears the spoken language and then uses the site's captions for it", { skip: !hasFfmpeg() }, () => {
  const fake = {
    meta: { id: "abc", title: "Zoo", subtitles: { en: [{}], de: [{}] } },
    media: { from: "$DIR/ramp.mp4", to: "$OUT/Zoo.mp4" },
    info: { title: "Zoo", duration: 4 },
    captions: CAPTIONS,
  };
  withSandbox(fake, ({ dir, out, grabit, calls }) => {
    makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--video", "--transcript", "--json").stdout);

    assert.deepEqual(result.transcript, { file: path.join(out, "Zoo.srt"), source: "captions", language: "en", language_detected_by: "whisper", cues: 3 });
    assert.ok(calls().some((call) => call[0] === "whisper-cli" && call.includes("-dl")));
    assert.ok(!calls().some((call) => call[0] === "whisper-cli" && call.includes("-osrt")));
  });
});

test("--transcript falls back to whisper and shifts its times to the original media", { skip: !hasFfmpeg() }, () => {
  const fake = {
    meta: { id: "abc", title: "Ramp", language: "pt", automatic_captions: { "en-orig": [{}] } },
    media: { from: "$DIR/ramp.mp4", to: "$OUT/Ramp (0m02s-0m04s).mp4" },
    info: { title: "Ramp", duration: 4 },
  };
  withSandbox(fake, ({ dir, out, grabit, calls }) => {
    makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--video", "--section", "2-4", "--transcript", "--json").stdout);

    assert.deepEqual(result.transcript, { file: path.join(out, "Ramp (0m02s-0m04s).srt"), source: "whisper", model: "test", language: "en", language_detected_by: "whisper", cues: 1 });
    assert.equal(fs.readFileSync(result.transcript.file, "utf8"), "1\n00:00:03,000 --> 00:00:04,000\nhello from whisper\n");
    assert.ok(calls().some((call) => call[0] === "whisper-cli"));
  });
});

test("--frames on a local file names each still by its real time in the original", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit, calls }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--video", "--section", "1-3", "--frames", "2", "--json").stdout);

    assert.equal(result.files[0].file, path.join(out, "ramp (0m01s-0m03s).mp4"));
    assert.deepEqual(
      { count: result.frames.count, first: result.frames.first, last: result.frames.last },
      { count: 4, first: 1, last: 2.5 }
    );
    for (const name of fs.readdirSync(result.frames.dir)) {
      const time = Number(name.slice(1, -4));
      const original = stillAt(source, time, path.join(dir, "original.jpg"));
      assert.ok(Math.abs(meanLuma(path.join(result.frames.dir, name)) - meanLuma(original)) < 4, `${name} doesn't match the original at ${time}s`);
    }
    assert.throws(calls, /ENOENT/);
  });
});

test("file names stay free of glob characters while the JSON keeps the real title", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "clip [draft].mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--section", "1-2", "--json").stdout);

    assert.equal(result.files[0].file, path.join(out, "clip _draft_ (0m01s-0m02s).mp3"));
    assert.equal(result.files[0].title, "clip [draft]");
  });
});

test("a local WebM with no duration in its header is measured and cut", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = path.join(dir, "recording.webm");
    // Writing to a pipe stops ffmpeg from seeking back to fill in the duration, like a browser recorder.
    const recording = spawnSync(
      "ffmpeg",
      ["-v", "error", "-f", "lavfi", "-i", "sine=d=4", "-c:a", "libopus", "-f", "webm", "-"],
      { maxBuffer: 16 * 1024 ** 2 }
    );
    fs.writeFileSync(source, recording.stdout);
    const header = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", source], { encoding: "utf8" });
    assert.equal(header.stdout.trim(), "N/A");

    const whole = JSON.parse(grabit(source, "-o", out, "--json").stdout);
    assert.equal(whole.files[0].file, source);
    assert.ok(Math.abs(whole.files[0].duration - 4) < 0.1, `duration was ${whole.files[0].duration}`);

    const cut = JSON.parse(grabit(source, "-o", out, "--section", "1-3", "--json").stdout);
    assert.ok(Math.abs(cut.files[0].duration - 2) < 0.1, `clip duration was ${cut.files[0].duration}`);
    assert.ok(Math.abs(cut.files[0].source_duration - 4) < 0.1);
  });
});

function size(file) {
  const res = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file], { encoding: "utf8" });
  return res.stdout.trim();
}

test("--crop and --zoom shape the stills and --sheet lays them out, leaving the source alone", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--frames", "2", "--crop", "0,8,64,16", "--zoom", "2", "--sheet", "--json").stdout);

    assert.equal(result.files[0].file, source);
    assert.equal(size(path.join(result.frames.dir, "t000000.000.jpg")), "128,32");
    assert.deepEqual(result.sheets, [{ file: path.join(out, "ramp sheet.jpg"), columns: 1, rows: 8, times: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5] }]);
    assert.equal(size(result.sheets[0].file), "128,340");
  });
});

test("--sheet alone spreads one sheet of stills over the section, on the original clock", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const { sheets } = JSON.parse(grabit(source, "-o", out, "--sheet", "--json").stdout);
    assert.equal(sheets.length, 1);
    assert.equal(sheets[0].times.length, 36);
    assert.deepEqual([sheets[0].times[0], sheets[0].times.at(-1)], [0, 3.9]);

    const section = JSON.parse(grabit(source, "-o", out, "--section", "2-3", "--sheet", "--json").stdout);
    assert.equal(section.sheets[0].times.length, 10);
    assert.equal(section.sheets[0].times[0], 2);
  });
});

test("long frame runs continue on a second sheet", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--frames", "10", "--sheet", "--json").stdout);

    assert.deepEqual(result.sheets.map((sheet) => sheet.times.length), [36, 4]);
    assert.ok(result.sheets.every((sheet) => fs.existsSync(sheet.file)));
  });
});

test("--video --crop saves a cropped copy of the section", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--video", "--section", "1-3", "--crop", "0,0,32,24", "--json").stdout);

    assert.equal(result.files[0].file, path.join(out, "ramp (0m01s-0m03s) crop.mp4"));
    assert.equal(size(result.files[0].file), "32,24");
    assert.ok(Math.abs(result.files[0].duration - 2) < 0.1);
  });
});

test("--video --crop on a link keeps the download and adds the cropped copy", { skip: !hasFfmpeg() }, () => {
  const fake = { media: { from: "$DIR/ramp.mp4", to: "$OUT/Ramp.mp4" }, info: { title: "Ramp", duration: 4 } };
  withSandbox(fake, ({ dir, out, grabit }) => {
    makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--video", "--crop", "0,0,32,24", "--json").stdout);

    assert.equal(result.files[0].file, path.join(out, "Ramp crop.mp4"));
    assert.equal(size(result.files[0].file), "32,24");
    assert.ok(fs.existsSync(path.join(out, "Ramp.mp4")));
  });
});

test("picture options explain what they are missing", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const error = (...argv) => JSON.parse(grabit(source, "-o", out, "--json", ...argv).stdout).error;

    assert.match(error("--crop", "0,0,32,24"), /add --frames FPS, --sheet or --video/);
    assert.match(error("--frames", "1", "--crop", "40,0,32,24"), /falls outside the 64x48 picture/);
    assert.match(error("--frames", "1", "--crop", "1,2,3"), /X,Y,WIDTH,HEIGHT/);
  });
});

test("options accept =value, and a mistyped one says what to use", () => {
  withSandbox({}, ({ out, grabit }) => {
    assert.deepEqual(parseArgs(["node", "cli.js", "x", "--section=1-2", "--", "--frames=1"]).section, { start: 1, end: 2 });
    const hint = (...argv) => JSON.parse(grabit("x", "-o", out, "--json", ...argv).stdout).hint;

    assert.equal(hint("--frame", "2"), "Did you mean --frames?");
    assert.match(hint("--sheet", "16"), /--sheet takes no number/);
    assert.match(hint("--nope"), /grabit --help/);
  });
});

test("piped --help has no color codes", () => {
  withSandbox({}, ({ grabit }) => {
    assert.ok(!grabit("--help").stdout.includes("\x1b["));
  });
});

test("video results carry their size, and analyzing a saved clip warns that times restart", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const cut = JSON.parse(grabit(source, "-o", out, "--video", "--section", "1-3", "--json").stdout);
    assert.deepEqual([cut.files[0].width, cut.files[0].height], [64, 48]);
    assert.equal(cut.note, undefined);

    const again = JSON.parse(grabit(cut.files[0].file, "-o", out, "--sheet", "--json").stdout);
    assert.match(again.note, /cut this clip starting at 0:01 of the original/);
  });
});

test("--info describes a link or a file and saves nothing", { skip: !hasFfmpeg() }, () => {
  const meta = { id: "abc", title: "Zoo", duration: 19, width: 320, height: 240, subtitles: { en: [{}], de: [{}], live_chat: [{}] }, webpage_url: "https://youtu.be/abc", extractor: "youtube" };
  withSandbox({ meta }, ({ dir, out, grabit, calls }) => {
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", path.join(out, "missing"), "--info", "--json").stdout);
    assert.deepEqual(result.info, { title: "Zoo", duration: 19, width: 320, height: 240, language: null, captions: ["en", "de"], id: "abc", url: "https://youtu.be/abc", site: "youtube" });
    assert.ok(calls().every((call) => call.includes("-J")));

    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const local = JSON.parse(grabit(source, "--info", "--json").stdout).info;
    assert.deepEqual([local.duration, local.width, local.height], [4, 64, 48]);
    assert.deepEqual(fs.readdirSync(out), []);

    assert.match(JSON.parse(grabit(source, "--info", "--sheet", "--json").stdout).error, /can't be combined/);
  });
});

test("--captions-only hears the language when the video doesn't say it, and keeps no audio", { skip: !hasFfmpeg() }, () => {
  const fake = {
    meta: { id: "abc", title: "Zoo", duration: 60, subtitles: { en: [{}], de: [{}] } },
    media: { from: "$DIR/ramp.mp4", to: "$OUT/sample.mp3" },
    info: { title: "Zoo", duration: 4 },
    captions: CAPTIONS,
  };
  withSandbox(fake, ({ dir, out, grabit, calls }) => {
    makeRamp(path.join(dir, "ramp.mp4"));
    const folder = path.join(out, "captions");
    fs.mkdirSync(folder);
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", folder, "--captions-only", "--section", "2-60", "--json").stdout);

    assert.equal(result.transcript.language, "en");
    assert.equal(result.transcript.language_detected_by, "whisper");
    assert.deepEqual(fs.readdirSync(folder), [path.basename(result.transcript.file)]);
    const sample = calls().find((call) => call.includes("--download-sections"));
    assert.equal(sample[sample.indexOf("--download-sections") + 1], "*16-46");
  });
});

test("a failed run leaves no temporary audio or folders behind", { skip: !hasFfmpeg() }, () => {
  const fake = { meta: { id: "abc", title: "Zoo", subtitles: { de: [{}] } }, media: { from: "$DIR/ramp.mp4", to: "$OUT/sample.mp3" }, info: { title: "Zoo", duration: 4 } };
  withSandbox(fake, ({ dir, out, grabit }) => {
    makeRamp(path.join(dir, "ramp.mp4"));
    const temp = path.join(dir, "tmp");
    fs.mkdirSync(temp);
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = temp;
    try {
      const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--captions-only", "--json").stdout);
      assert.match(result.error, /doesn't say which language/);
      assert.deepEqual(fs.readdirSync(temp), []);
    } finally {
      if (previous === undefined) {
        delete process.env.TMPDIR;
      } else {
        process.env.TMPDIR = previous;
      }
    }
  });
});

test("without a whisper model, the error offers the site's languages before a download", { skip: !hasFfmpeg() }, () => {
  const fake = { meta: { id: "abc", title: "Zoo", subtitles: { en: [{}], de: [{}] } }, media: { to: "$OUT/Zoo.mp3" }, info: { title: "Zoo", duration: 4 }, model: "$DIR/absent.bin" };
  withSandbox(fake, ({ out, grabit }) => {
    for (const mode of ["--captions-only", "--transcript"]) {
      const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, mode, "--json").stdout);
      assert.match(result.error, /GRABIT_WHISPER_MODEL points to a missing file/);
      assert.match(result.hint, /^Pass --lang with one of: en, de .*Or, for whisper: Run `grabit models install/);
    }
  });
});

// Stands in for curl against Hugging Face: a header lookup, then a download that can stop halfway.
const FAKE_CURL = `#!/usr/bin/env node
const fs = require("fs");
const crypto = require("crypto");
const argv = process.argv.slice(2);
const body = "pretend-model-weights";
if (argv.includes("-sSI")) {
  if (argv.at(-1).includes("nope")) { process.stdout.write("HTTP/2 404\\r\\n"); process.exit(0); }
  const sha = crypto.createHash("sha256").update(process.env.FAKE_CURL === "corrupt" ? "other" : body).digest("hex");
  process.stdout.write('HTTP/2 302\\r\\nx-linked-size: ' + body.length + '\\r\\nx-linked-etag: "' + sha + '"\\r\\n');
  process.exit(0);
}
const out = argv[argv.indexOf("-o") + 1];
const have = fs.existsSync(out) ? fs.statSync(out).size : 0;
const stops = process.env.FAKE_CURL === "stops";
fs.appendFileSync(out, body.slice(have, stops ? have + 5 : undefined));
process.exit(stops ? 18 : 0);
`;

test("models install resumes, verifies and lists what grabit will use", () => {
  withSandbox({}, ({ dir }) => {
    fs.writeFileSync(path.join(dir, "bin", "curl"), FAKE_CURL, { mode: 0o755 });
    const run = (mode, ...argv) =>
      JSON.parse(
        spawnSync(process.execPath, [CLI, "models", ...argv, "--json"], {
          encoding: "utf8",
          env: { ...process.env, HOME: dir, PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, FAKE_CURL: mode, GRABIT_WHISPER_MODEL: "" },
        }).stdout
      );
    const file = path.join(dir, ".local", "share", "whisper", "models", "ggml-base.bin");

    assert.match(run("stops", "install", "base").hint, /resume/);
    assert.ok(!fs.existsSync(file));

    const done = run("ok", "install", "base").model;
    assert.deepEqual(done, { name: "base", file, bytes: 21, used: true, downloaded: true });
    assert.equal(fs.readFileSync(file, "utf8"), "pretend-model-weights");
    assert.equal(run("ok", "install", "base").model.downloaded, false);
    const listed = run("ok", "list");
    assert.deepEqual(listed.models.map((model) => [model.name, model.used]), [["base", true]]);
    assert.deepEqual(listed.available.map((model) => model.name), ["large-v3-turbo", "small"]);

    assert.match(run("corrupt", "install", "small").error, /checksum/);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ["ggml-base.bin"]);
    assert.match(run("ok", "install", "nope").error, /no whisper.cpp model called nope/);
    assert.match(run("ok", "install").error, /name the model/);
  });
});

test("--version reports the package version, unless it belongs to yt-dlp", () => {
  const { version } = require("../package.json");
  withSandbox(SONG, ({ out, grabit, calls }) => {
    assert.equal(grabit("-v").stdout, `${version}\n`);
    assert.deepEqual(JSON.parse(grabit("--version", "--json").stdout), { ok: true, version });

    grabit("https://youtu.be/abc", "-o", out, "--json", "--", "--version");
    assert.ok(calls()[0].includes("--version"));
  });
});

const FAKE_NPM = `#!/usr/bin/env node
if (process.argv[2] === "install" && process.env.FAKE_NPM_ERROR) { process.stderr.write(process.env.FAKE_NPM_ERROR); process.exit(1); }
const fs = require("fs");
const [command] = process.argv.slice(2);
if (command === "view") console.log(process.env.FAKE_LATEST);
if (command === "root") console.log(process.env.FAKE_ROOT);
if (command === "install") fs.appendFileSync(process.env.FAKE_LOG, process.argv.slice(2).join(" ") + "\\n");
`;

test("update runs npm only for a copy npm installed, and only when there is something newer", () => {
  withSandbox({}, ({ dir }) => {
    fs.writeFileSync(path.join(dir, "bin", "npm"), FAKE_NPM, { mode: 0o755 });
    const { version } = require("../package.json");
    const install = (root) => {
      const copy = path.join(dir, root, "@logbookfordevs", "grabit");
      for (const file of ["cli.js", "lib", "package.json"]) {
        fs.cpSync(path.join(__dirname, "..", file), path.join(copy, file), { recursive: true });
      }
      return path.join(copy, "cli.js");
    };
    const [global, elsewhere] = [install("global"), install("elsewhere")];
    const log = path.join(dir, "npm.log");
    const run = (cli, latest, npmError = "") =>
      JSON.parse(
        spawnSync(process.execPath, [cli, "update", "--json"], {
          encoding: "utf8",
          env: { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, FAKE_LATEST: latest, FAKE_NPM_ERROR: npmError, FAKE_ROOT: path.join(dir, "global"), FAKE_LOG: log },
        }).stdout
      );

    assert.equal(run(global, version).updated, false);
    assert.match(run(elsewhere, "99.0.0").command, /^npm install -g/);
    assert.match(run(CLI, "99.0.0").command, /^git -C .* pull$/);
    assert.ok(!fs.existsSync(log));

    const done = run(global, "99.0.0");
    assert.equal(done.updated, true);
    assert.match(done.reminder, /brew upgrade yt-dlp/);
    assert.equal(fs.readFileSync(log, "utf8"), "install -g @logbookfordevs/grabit@latest\n");

    const early = run(global, "99.0.0", "npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/@logbookfordevs/grabit/-/grabit-99.0.0.tgz");
    assert.match(early.error, /99\.0\.0 was just released/);
    assert.match(early.hint, /again in a few minutes/);
    assert.match(run(global, "99.0.0", "npm error code EACCES").error, /wasn't allowed/);
  });
});

function onlyOnPath(dir, ...argv) {
  const bin = path.join(dir, "bin");
  if (!fs.existsSync(path.join(bin, "node"))) {
    fs.symlinkSync(process.execPath, path.join(bin, "node"));
  }
  return spawnSync(process.execPath, [CLI, ...argv, "--json"], {
    encoding: "utf8",
    env: { ...process.env, HOME: dir, PATH: bin, GRABIT_WHISPER_MODEL: "", FAKE_YTDLP: JSON.stringify({ media: { to: path.join(dir, "out", "Zoo.webm") }, info: { title: "Zoo" } }), FAKE_LOG: path.join(dir, "calls.log") },
  });
}

test("without ffmpeg, a video download warns and doctor says what to install", () => {
  withSandbox({}, ({ dir, out }) => {
    fs.writeFileSync(path.join(dir, "bin", "brew"), "#!/bin/sh\n", { mode: 0o755 });
    const saved = JSON.parse(onlyOnPath(dir, "https://youtu.be/abc", "-o", out, "--video").stdout);
    assert.equal(saved.ok, true);
    assert.match(saved.warning, /ffmpeg not found/);

    const report = JSON.parse(onlyOnPath(dir, "doctor").stdout);
    assert.equal(report.ready, false);
    const byName = Object.fromEntries(report.checks.map((check) => [check.name, check]));
    assert.equal(byName["yt-dlp"].found, true);
    assert.equal(byName.ffmpeg.fix, "brew install ffmpeg");
    assert.equal(byName["whisper model"].fix, "grabit models install large-v3-turbo");

    const source = path.join(dir, "a.wav");
    fs.writeFileSync(source, "x");
    assert.equal(JSON.parse(onlyOnPath(dir, source, "-o", out).stdout).error, "ffprobe not found on PATH");
  });
});

test("sections shorter than a second get their own files, and one past the end says so", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const run = (...argv) => JSON.parse(grabit(source, "-o", out, "--json", ...argv).stdout);

    assert.equal(run("--section", "2-2.4").files[0].file, path.join(out, "ramp (0m02s-0m02.4s).mp3"));
    assert.equal(run("--section", "2.5-2.9").files[0].file, path.join(out, "ramp (0m02.5s-0m02.9s).mp3"));
    const overrun = run("--section", "3-30").files[0];
    assert.deepEqual(overrun.section, { start: 3, end: 4 });
    assert.equal(overrun.file, path.join(out, "ramp (0m03s-0m30s).mp3"));

    for (const extra of [[], ["--sheet"]]) {
      assert.equal(run("--section", "20-30", ...extra).error, "--section starts at 0:20, but the video is 0:04 long");
    }
  });
});

test("a link's section past the end explains itself instead of blaming ffmpeg", () => {
  withSandbox({ exit: 0, meta: { duration: 19 }, info: { title: "Zoo", duration: 19 }, media: { to: "$OUT/Zoo.mp3" }, stubProbe: true }, ({ out, grabit }) => {
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--section", "40-50", "--json").stdout);
    assert.equal(result.error, "--section starts at 0:40, but the video is 0:19 long");
  });
  assert.equal(explainFailure("ERROR: ffmpeg exited with code 234\n").hint, null);
});

test("local inputs are validated before any work", () => {
  withSandbox({}, ({ out, grabit }) => {
    assert.match(JSON.parse(grabit("/nope/missing.mp4", "-o", out, "--json").stdout).error, /not a URL or an existing file/);
    assert.match(JSON.parse(grabit(__filename, "-o", out, "--captions-only", "--json").stdout).error, /needs a link/);
  });
});

test("pickCaptions prefers manual captions, then the original-language auto captions", () => {
  assert.deepEqual(pickCaptions({ language: "pt", subtitles: { "pt-BR": [{}] }, automatic_captions: { "pt-orig": [{}] } }), { lang: "pt-BR", source: "captions" });
  assert.deepEqual(pickCaptions({ automatic_captions: { "es-orig": [{}], en: [{}] } }), { lang: "es-orig", source: "auto-captions" });
  assert.deepEqual(pickCaptions({ language: "pt", automatic_captions: { "pt-orig": [{}] } }, "en"), null);
});

test("YouTube's 'This video is unavailable' gets a hint", () => {
  assert.match(explainFailure("ERROR: [youtube] abc: This video is unavailable\n").hint, /unavailable/);
});

test("--max-res limits the download under its own name, and looking at a link never fetches 4K", { skip: !hasFfmpeg() }, () => {
  const fake = { media: { from: "$DIR/ramp.mp4", to: "$OUT/Ramp.mp4" }, info: { title: "Ramp", duration: 4 } };
  withSandbox(fake, ({ dir, out, grabit, calls }) => {
    makeRamp(path.join(dir, "ramp.mp4"));
    const asked = (...flags) => {
      fs.rmSync(path.join(out, "Ramp.mp4"), { force: true });
      assert.equal(grabit("https://youtu.be/abc", "-o", out, ...flags, "--json").status, 0);
      const call = calls().at(-1);
      return { sort: call.includes("-S") ? call[call.indexOf("-S") + 1] : null, name: path.basename(call[call.indexOf("-o") + 1]) };
    };

    assert.deepEqual(asked("--sheet"), { sort: "res:720", name: "%(title)s (max 720p).%(ext)s" });
    assert.deepEqual(asked("--video"), { sort: null, name: "%(title)s.%(ext)s" });
    assert.equal(asked("--video", "--sheet").sort, null);
    assert.equal(asked("--sheet", "--frames", "1").sort, "res:1080");
    assert.equal(asked("--frames", "1", "--crop", "0,0,50%,50%").sort, "res:1080");
    assert.equal(asked("--frames", "1", "--video").sort, null);
    assert.equal(asked("--video", "--max-res", "480p").sort, "res:480");
    assert.equal(asked("--mp4", "--max-res", "480").sort, "res:480,vcodec:h264,acodec:aac");
    assert.equal(asked("--mp4", "--max-res", "1080").sort, "vcodec:h264,res:1080,acodec:aac");

    assert.match(JSON.parse(grabit("https://youtu.be/abc", "--max-res", "720", "--json").stdout).error, /--video, --frames or --sheet/);
    assert.match(JSON.parse(grabit(path.join(dir, "ramp.mp4"), "-o", out, "--video", "--max-res", "720", "--json").stdout).error, /with a link/);
  });
});

test("--crop takes percentages of the picture", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const cropped = JSON.parse(grabit(source, "-o", out, "--video", "--crop", "0,75%,100%,25%", "--json").stdout);
    assert.deepEqual([cropped.files[0].width, cropped.files[0].height], [64, 12]);

    assert.match(JSON.parse(grabit(source, "-o", out, "--video", "--crop", "50%,0,60%,100%", "--json").stdout).error, /50%,0,60%,100% falls outside/);
  });
});

test("a clip grabit cut remembers where it came from after a rename or a second cut", { skip: !hasFfmpeg() }, () => {
  const fake = { media: { from: "$DIR/ramp.mp4", to: "$OUT/Ramp (0m02s-end).mp4" }, info: { title: "Ramp", duration: 6 } };
  withSandbox(fake, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const noteFor = (file) => JSON.parse(grabit(file, "-o", out, "--sheet", "--json").stdout).note;
    const renamed = (file) => {
      const target = path.join(dir, `renamed${path.extname(file)}`);
      fs.renameSync(file, target);
      return target;
    };

    const local = JSON.parse(grabit(source, "-o", out, "--video", "--section", "1-4", "--json").stdout).files[0].file;
    const first = renamed(local);
    assert.match(noteFor(first), /starting at 0:01 of the original/);
    const second = JSON.parse(grabit(first, "-o", out, "--video", "--section", "1-2", "--json").stdout).files[0].file;
    assert.match(noteFor(second), /starting at 0:02 of the original/);

    const link = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--video", "--section", "2-", "--json").stdout).files[0];
    assert.equal(link.bytes, fs.statSync(link.file).size);
    assert.match(noteFor(renamed(link.file)), /starting at 0:02 of the original/);
    assert.equal(noteFor(source), undefined);
    const opening = JSON.parse(grabit(source, "-o", out, "--video", "--section", "0-2", "--json").stdout).files[0].file;
    assert.equal(noteFor(opening), undefined);
  });
});

test("an unsure language detection comes with a warning", { skip: !hasFfmpeg() }, () => {
  const source = (confidence) => ({ confidence, media: { from: "$DIR/ramp.mp4", to: "$OUT/Ramp.mp4" }, info: { title: "Ramp", duration: 4 }, meta: { title: "Ramp" } });
  for (const [confidence, expected] of [["0.41", /wasn't sure .*"en" \(confidence 0.41\).*--lang/], ["0.90", null]]) {
    withSandbox(source(confidence), ({ dir, out, grabit }) => {
      makeRamp(path.join(dir, "ramp.mp4"));
      const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--transcript", "--json").stdout);
      assert.equal(result.transcript.language, "en");
      if (expected) {
        assert.match(result.warning, expected);
      } else {
        assert.equal(result.warning, undefined);
      }
    });
  }
});

test("--frames at the video's own rate keeps every frame, even with millisecond timestamps", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    for (const name of ["clip.mp4", "clip.mkv"]) {
      const source = path.join(dir, name);
      spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=64x48:r=30:d=3", "-c:v", "libx264", source]);
      assert.equal(JSON.parse(grabit(source, "-o", out, "--frames", "30", "--json").stdout).frames.count, 90, name);
      assert.equal(JSON.parse(grabit(source, "-o", out, "--sheet", "--json").stdout).sheets.length, 1, name);
    }
  });
});

test("whisper hears each stretch of speech at its own time, across long pauses", { skip: !hasFfmpeg() }, () => {
  const speech = "Speech segment 0: start = 0.00, end = 70.00\nSpeech segment 1: start = 280.00, end = 400.00";
  withSandbox({ speech }, ({ dir, out, grabit, calls }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--transcript", "--json").stdout);
    assert.match(fs.readFileSync(result.transcript.file, "utf8"), /^1\n00:00:03,500 --> 00:00:04,0\d\d\nhello from whisper\n$/);
    assert.equal(calls().filter((call) => call.includes("-osrt")).length, 1);
  });
});

test("sound without speech is still transcribed, with a warning", { skip: !hasFfmpeg() }, () => {
  withSandbox({ speech: "Detected 0 speech segments:" }, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--transcript", "--json").stdout);
    assert.equal(result.transcript.cues, 1);
    assert.match(result.warning, /no clear speech found.*transcript may be wrong/);
  });
});

test("a missing output folder is created, a file in its place is refused", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const target = path.join(out, "new", "folder");
    assert.ok(fs.existsSync(JSON.parse(grabit(source, "-o", target, "--section", "1-2", "--json").stdout).files[0].file));
    assert.match(JSON.parse(grabit(source, "-o", source, "--json").stdout).error, /is a file, not a directory/);
  });
});

test("links with the same title get their own files, and repeating one reuses its file", { skip: !hasFfmpeg() }, () => {
  const fake = { keepsExisting: true, media: { from: "$DIR/ramp.mp4", to: "$OUT/Video by ana.mp4" }, info: { id: "ana", title: "Video by ana", duration: 4, extractor: "ig" } };
  withSandbox(fake, ({ dir, out, grabit, calls }) => {
    makeRamp(path.join(dir, "ramp.mp4"));
    const save = (id, ...flags) => {
      fake.info.webpage_url = `https://ig.com/${id}`;
      return path.basename(JSON.parse(grabit(`https://ig.com/${id}`, "-o", out, "--video", ...flags, "--json").stdout).files[0].file);
    };

    assert.equal(save("one"), "Video by ana.mp4");
    assert.equal(save("two"), "Video by ana (ana).mp4");
    const downloads = calls().length;
    assert.equal(save("one"), "Video by ana.mp4");
    assert.equal(calls().length, downloads + 1);
    assert.equal(save("one", "--mp4"), "Video by ana (ana 2).mp4");
  });
});

test("nothing grabit didn't make is overwritten", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp.mp4"));
    const edited = path.join(dir, "ramp.srt");
    fs.writeFileSync(edited, "by hand");
    const run = (...argv) => JSON.parse(grabit(source, "-o", dir, ...argv, "--json").stdout);

    assert.equal(run("--transcript").transcript.file, path.join(dir, "ramp (2).srt"));
    assert.equal(run("--transcript").transcript.file, path.join(dir, "ramp (2).srt"));
    assert.equal(fs.readFileSync(edited, "utf8"), "by hand");

    const crop = path.join(dir, "ramp crop.mp4");
    fs.writeFileSync(crop, "mine");
    assert.match(run("--video", "--crop", "0,0,1,1").error, /less than 2 pixels/);
    assert.equal(run("--video", "--crop", "0,0,32,24").files[0].file, path.join(dir, "ramp crop (2).mp4"));
    assert.equal(run("--video", "--crop", "0,0,16,16").files[0].file, path.join(dir, "ramp crop (3).mp4"));
    assert.equal(fs.readFileSync(crop, "utf8"), "mine");
    assert.ok(!fs.readdirSync(dir).some((name) => name.startsWith(".grabit")));
  });
});

test("--mp4 converts what wouldn't play anywhere, from a link or a file", { skip: !hasFfmpeg() }, () => {
  const fake = { media: { from: "$DIR/vp9.mp4", to: "$OUT/Clip.mp4" }, info: { id: "abc", title: "Clip", duration: 1 } };
  withSandbox(fake, ({ dir, out, grabit }) => {
    const source = path.join(dir, "vp9.mp4");
    spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=64x48:d=1", "-c:v", "libvpx-vp9", source]);
    for (const from of ["https://youtu.be/abc", source]) {
      const { file } = JSON.parse(grabit(from, "-o", out, "--mp4", "--json").stdout).files[0];
      assert.notEqual(file, source);
      const codec = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim();
      assert.equal(codec, "h264,yuv420p");
    }
  });
});

test("stills of a local section come straight from the file, at its own times", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = makeRamp(path.join(dir, "ramp 100%.mp4"));
    const result = JSON.parse(grabit(source, "-o", out, "--section", "1.35-3.35", "--frames", "5", "--sheet", "--transcript", "--json").stdout);
    assert.equal(result.files[0].file, source);
    assert.equal(result.frames.first, 1.4);
    assert.ok(Math.abs(meanLuma(path.join(result.frames.dir, "t000001.400.jpg")) - meanLuma(stillAt(source, 1.4, path.join(dir, "ref.jpg")))) < 1);
    assert.match(fs.readFileSync(result.transcript.file, "utf8"), /00:00:02,350/);
    assert.ok(!fs.readdirSync(out).some((name) => name.endsWith(").mp4")));
  });
});

test("captions repeated after a pause stay apart, and sections trim the ones on their edges", () => {
  const cue = (n, from, to, text) => `${n}\n00:00:0${from} --> 00:00:0${to}\n${text}\n`;
  const fake = {
    meta: { id: "abc", title: "Zoo", language: "en", subtitles: { en: [{}] } },
    captions: [cue(1, "0,100", "0,300", "Yes."), cue(2, "1,200", "1,800", "No."), cue(3, "2,000", "2,400", "Yes.")].join("\n"),
  };
  withSandbox(fake, ({ out, grabit, calls }) => {
    const result = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--captions-only", "--section", "1-1.5", "--json", "--", "--add-header", "X: y").stdout);
    assert.equal(fs.readFileSync(result.transcript.file, "utf8"), "1\n00:00:01,200 --> 00:00:01,500\nNo.\n");
    assert.ok(calls().every((call) => call.includes("--add-header")));
  });
});

test("cover art is not a video, and other comments are not a clip's origin", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const ramp = makeRamp(path.join(dir, "ramp.mp4"));
    const song = path.join(dir, "song.mp3");
    spawnSync("ffmpeg", ["-v", "error", "-i", ramp, "-i", stillAt(ramp, 1, path.join(dir, "cover.jpg")), "-map", "0:a", "-map", "1:v", "-c:v", "copy", "-disposition:v", "attached_pic", song]);
    assert.match(JSON.parse(grabit(song, "-o", out, "--sheet", "--json").stdout).error, /no video stream/);
    assert.equal(JSON.parse(grabit(song, "-o", out, "--json").stdout).kind, "audio");

    const noted = path.join(dir, "noted.mp4");
    spawnSync("ffmpeg", ["-v", "error", "-i", ramp, "-c", "copy", "-metadata", "title=grabit clip from 42s", "-metadata", "comment=human notes", noted]);
    assert.equal(JSON.parse(grabit(noted, "-o", out, "--sheet", "--json").stdout).note, undefined);
    const { file } = JSON.parse(grabit(noted, "-o", out, "--video", "--section", "1-2", "--json").stdout).files[0];
    const comment = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format_tags=comment", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim();
    assert.equal(comment, "human notes | grabit clip from 1s");
  });
});

test("options without a usable value say so", () => {
  const error = (...argv) => JSON.parse(spawnSync(process.execPath, [CLI, "https://youtu.be/abc", ...argv], { encoding: "utf8" }).stdout).error;
  assert.match(error("-o", "--json"), /^-o needs a value \(got --json\)/);
  assert.match(error("--json", "--lang"), /^--lang needs a value \(got nothing\)/);
  assert.match(error("--json", "--frames", "Infinity"), /--frames expects/);
});

test("--frames changes finds when a small spot changes", { skip: !hasFfmpeg() }, () => {
  withSandbox({}, ({ dir, out, grabit }) => {
    const source = path.join(dir, "label.mp4");
    const label = "drawbox=x=300:y=220:w=12:h=12:c=white:t=fill:enable='gte(t,2.4)'";
    spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=navy:s=320x240:r=10:d=5,${label}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", source]);
    const look = (...argv) => JSON.parse(grabit(source, "-o", out, "--frames", "changes", "--sheet", ...argv, "--json").stdout);
    assert.deepEqual(look("--crop", "80%,80%,20%,20%").frames.times, [0, 2.4]);
    assert.deepEqual(look("--section", "2-4").sheets[0].times, [2, 2.4]);
    assert.deepEqual(look("--section", "3-4").frames.times, [3]);
  });
});

test("setup installs only what was asked, and nothing without a yes", () => {
  withSandbox({}, ({ dir }) => {
    const run = (...argv) => {
      const res = onlyOnPath(dir, "setup", "--json", ...argv);
      const report = JSON.parse(res.stdout);
      return { status: res.status, report, steps: Object.fromEntries(report.steps.map((step) => [step.name, step.status])) };
    };
    onlyOnPath(dir, "--version");
    const log = path.join(dir, "brew.log");
    const installed = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);

    const bare = run("--yes");
    assert.equal(bare.report.manager, null);
    assert.equal(bare.steps.ffmpeg, "manual");
    assert.equal(bare.status, 1);

    fs.writeFileSync(path.join(dir, "bin", "brew"), `#!/bin/sh\n[ "$1" = --version ] || echo "$*" >> "${log}"\n`, { mode: 0o755 });
    assert.equal(run().steps.ffmpeg, "planned");
    assert.deepEqual(installed(), []);

    const yes = run("--yes");
    assert.equal(yes.steps.ffmpeg, "installed");
    assert.equal(yes.steps["whisper model large-v3-turbo"], "skipped");
    assert.deepEqual(installed(), ["install ffmpeg"]);
  });
});

test("on apt, setup installs ffmpeg with it and leaves whisper to the user", () => {
  withSandbox({}, ({ dir }) => {
    fs.writeFileSync(path.join(dir, "bin", "apt-get"), "#!/bin/sh\n", { mode: 0o755 });
    fs.rmSync(path.join(dir, "bin", "whisper-cli"));
    const report = JSON.parse(onlyOnPath(dir, "setup").stdout);
    const byName = Object.fromEntries(report.steps.map((step) => [step.name, step]));

    assert.equal(report.manager, "apt");
    assert.match(byName.ffmpeg.command, /apt-get install -y ffmpeg$/);
    assert.equal(byName.ffmpeg.status, "planned");
    assert.equal(byName["whisper-cpp"].status, "manual");
  });
});

test("without deno, yt-dlp is told to run YouTube's JavaScript with node", () => {
  withSandbox({}, ({ dir, out }) => {
    const log = path.join(dir, "args.log");
    fs.writeFileSync(path.join(dir, "bin", "yt-dlp"), `#!/bin/sh\nif [ "$1" = --help ]; then echo --js-runtimes; else echo "$*" >> "${log}"; fi\n`, { mode: 0o755 });
    onlyOnPath(dir, "https://youtu.be/abc", "-o", out);
    assert.match(fs.readFileSync(log, "utf8"), /^--js-runtimes node:.*youtu\.be\/abc/m);
  });
});
