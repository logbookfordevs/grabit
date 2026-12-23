const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { buildYtDlpArgs, explainFailure, formatSummary, getOpenCommand, parseArgs, parseSection, theme } = require("../cli");

const CLI = path.join(__dirname, "..", "cli.js");

function withFakeYtDlp(script, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grabit-test-"));
  const bin = path.join(dir, "bin");
  const out = path.join(dir, "out");
  fs.mkdirSync(bin);
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(bin, "ffprobe"), `#!/bin/sh\necho 7.000000\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "yt-dlp"), `#!/bin/sh\n[ "$1" = "--version" ] && exit 0\necho "$@" > "${dir}/args"\n${script}\n`, { mode: 0o755 });
  try {
    return run({
      out,
      args: () => fs.readFileSync(path.join(dir, "args"), "utf8").trim(),
      grabit: (...argv) =>
        spawnSync(process.execPath, [CLI, ...argv], {
          encoding: "utf8",
          env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, OUT: out },
        }),
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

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
  withFakeYtDlp(
    `printf 'mp3' > "$OUT/Song.mp3"\necho '{"id":"abc","title":"Song","duration":19,"webpage_url":"https://youtu.be/abc","extractor":"youtube","filepath":"'"$OUT"'/Song.mp3"}'`,
    ({ out, grabit }) => {
      const res = grabit("https://youtu.be/abc", "-o", out, "--json");

      assert.equal(res.status, 0);
      assert.deepEqual(JSON.parse(res.stdout), {
        ok: true,
        kind: "audio",
        files: [{ file: path.join(out, "Song.mp3"), title: "Song", duration: 7, source_duration: 19, bytes: 3, id: "abc", url: "https://youtu.be/abc", site: "youtube" }],
      });
    }
  );
});

test("--json reports yt-dlp failures as error and hint", () => {
  withFakeYtDlp(`echo "ERROR: [youtube] abc: HTTP Error 403: Forbidden" >&2\nexit 1`, ({ out, grabit }) => {
    const res = grabit("https://youtu.be/abc", "-o", out, "--json");
    const result = JSON.parse(res.stdout);

    assert.equal(res.status, 1);
    assert.equal(result.ok, false);
    assert.equal(result.error, "[youtube] abc: HTTP Error 403: Forbidden");
    assert.match(result.hint, /--cookies-from-browser/);
  });
});

test("options after -- reach yt-dlp after grabit's defaults", () => {
  withFakeYtDlp(`echo '{"filepath":"'"$OUT"'/x.mp4"}'`, ({ out, grabit, args }) => {
    grabit("https://youtu.be/abc", "-o", out, "--video", "--json", "--", "-f", "worst", "--embed-subs");

    assert.match(args(), /-o \S+%\(title\)s\.%\(ext\)s .*-f worst --embed-subs https:\/\/youtu\.be\/abc$/);
  });
});

test("outside a terminal grabit hides progress and never prompts", () => {
  withFakeYtDlp("exit 0", ({ out, grabit, args }) => {
    assert.equal(grabit("https://youtu.be/abc", "-o", out).status, 0);
    assert.match(args(), /--no-progress/);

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
  assert.ok(args.includes("/tmp/%(title)s [1m30s-2m05s].%(ext)s"));
  assert.deepEqual(args.slice(args.indexOf("--download-sections"), args.indexOf("--download-sections") + 3), ["--download-sections", "*90-125", "--force-keyframes-at-cuts"]);

  const openEnded = buildYtDlpArgs({ url: "u", outputDir: "/tmp", noPlaylist: true, section: { start: 3723, end: null } });
  assert.ok(openEnded.includes("/tmp/%(title)s [1h02m03s-end].%(ext)s"));
  assert.ok(openEnded.includes("*3723-inf"));
});

test("--json reports the requested section and rejects bad ranges as JSON", () => {
  withFakeYtDlp(`printf 'mp3' > "$OUT/clip.mp3"\necho '{"duration":19,"filepath":"'"$OUT"'/clip.mp3"}'`, ({ out, grabit }) => {
    const ok = JSON.parse(grabit("https://youtu.be/abc", "-o", out, "--json", "--section", "0:05-0:12").stdout);
    assert.deepEqual(ok.files[0].section, { start: 5, end: 12 });
    assert.equal(ok.files[0].duration, 7);

    const bad = grabit("https://youtu.be/abc", "-o", out, "--section", "12-5", "--json");
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stdout).ok, false);
  });
});
