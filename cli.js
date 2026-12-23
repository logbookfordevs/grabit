#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const os = require("os");
const readline = require("readline/promises");
const { spawnSync } = require("child_process");

const DEFAULT_ARGS = {
  url: null,
  output: path.join(os.homedir(), "Downloads"),
  noPlaylist: true,
  cookiesFromBrowser: null,
  help: false,
  interactive: false,
  video: false,
  mp4: false,
  json: false,
  open: null,
  passthrough: [],
  section: null,
};

const RESULT_TEMPLATE = "after_move:%(.{id,title,duration,webpage_url,extractor,filepath})j";

const FAILURE_HINTS = [
  [/HTTP Error 403|Sign in to confirm|login required|cookies/i, "Retry with --cookies-from-browser chrome; if it persists, update yt-dlp (brew upgrade yt-dlp)."],
  [/HTTP Error 404|Unable to download webpage/i, "Check the URL; the page wasn't found or couldn't be reached."],
  [/Unsupported URL/i, "The site isn't supported by yt-dlp; check the link points at the media page."],
  [/Requested format is not available/i, "Drop custom -f/-S passthrough options or try without --mp4."],
  [/ffmpeg|ffprobe/i, "Install ffmpeg (brew install ffmpeg); it's needed for MP3 and merging video."],
  [/Video unavailable|Private video|removed/i, "The media is unavailable from here; it may be private, removed or region-locked."],
];

const supportsColor = !process.env.NO_COLOR;
const ansi = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  ink: "\x1b[38;5;223m",
  brass: "\x1b[38;5;180m",
  sea: "\x1b[38;5;73m",
  rose: "\x1b[38;5;174m",
  slate: "\x1b[38;5;244m",
};

function paint(value, codes, options = {}) {
  const color = options.color ?? supportsColor;
  if (!color) {
    return value;
  }
  return `${codes.join("")}${value}${ansi.reset}`;
}

const theme = {
  title: (value, options) => paint(value, [ansi.bold, ansi.brass], options),
  caption: (value, options) => paint(value, [ansi.dim, ansi.slate], options),
  label: (value, options) => paint(value, [ansi.brass], options),
  value: (value, options) => paint(value, [ansi.ink], options),
  accent: (value, options) => paint(value, [ansi.sea], options),
  warning: (value, options) => paint(value, [ansi.rose], options),
};

let jsonMode = false;

function die(message, code = 1, hint = null) {
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: message, hint })}\n`);
  } else {
    process.stderr.write(`${theme.warning("error")}: ${message}\n${hint ? `${theme.caption(`hint: ${hint}`)}\n` : ""}`);
  }
  process.exit(code);
}

function parseArgs(argv) {
  const args = { ...DEFAULT_ARGS };
  const rest = argv.slice(2);
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--") {
      args.passthrough = rest.slice(i + 1);
      break;
    }
    if (!args.url && !arg.startsWith("-")) {
      args.url = arg;
      continue;
    }
    if (arg === "-o" || arg === "--output") {
      i += 1;
      args.output = rest[i];
      continue;
    }
    if (arg === "--playlist") {
      args.noPlaylist = false;
      continue;
    }
    if (arg === "--video") {
      args.video = true;
      continue;
    }
    if (arg === "--mp4") {
      args.mp4 = true;
      args.video = true;
      continue;
    }
    if (arg === "--section") {
      i += 1;
      args.section = parseSection(rest[i]);
      continue;
    }
    if (arg === "--json") {
      args.json = true;
      continue;
    }
    if (arg === "--no-open") {
      args.open = false;
      continue;
    }
    if (arg === "--no-playlist") {
      args.noPlaylist = true;
      continue;
    }
    if (arg === "--cookies-from-browser") {
      i += 1;
      if (!rest[i]) {
        die("--cookies-from-browser requires a browser name");
      }
      args.cookiesFromBrowser = rest[i];
      continue;
    }
    if (arg === "-i" || arg === "--interactive") {
      args.interactive = true;
      continue;
    }
    if (arg === "-h" || arg === "--help") {
      args.help = true;
      continue;
    }
    die(`unknown argument: ${arg}`);
  }
  return args;
}

function parseTime(value) {
  const parts = value.split(":");
  if (parts.length > 3 || !parts.every((part) => /^\d+(\.\d+)?$/.test(part))) {
    return null;
  }
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

function parseSection(value) {
  const match = /^([^-]+)-([^-]*)$/.exec(value ?? "");
  const start = match ? parseTime(match[1]) : null;
  const end = match && match[2] ? parseTime(match[2]) : null;
  if (start === null || (match[2] && end === null) || (end !== null && end <= start)) {
    die(`--section expects START-END like 1:30-2:05, 90-125 or 1:30- (got ${value ?? "nothing"})`);
  }
  return { start, end };
}

function formatTimeLabel(seconds) {
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const sec = String(whole % 60).padStart(2, "0");
  return h ? `${h}h${String(m).padStart(2, "0")}m${sec}s` : `${m}m${sec}s`;
}

function sectionLabel({ start, end }) {
  return `${formatTimeLabel(start)}-${end === null ? "end" : formatTimeLabel(end)}`;
}

function buildYtDlpArgs({
  url,
  outputDir,
  noPlaylist,
  cookiesFromBrowser,
  video = false,
  mp4 = false,
  json = false,
  progress = true,
  passthrough = [],
  section = null,
}) {
  const name = section ? `%(title)s [${sectionLabel(section)}].%(ext)s` : "%(title)s.%(ext)s";
  const outputTemplate = path.join(outputDir, name);
  const ytdlpArgs = video
    ? []
    : ["-x", "--audio-format", "mp3", "--audio-quality", "0"];

  if (video && mp4) {
    ytdlpArgs.push("-S", "vcodec:h264,res,acodec:aac", "--merge-output-format", "mp4", "--remux-video", "mp4");
  }
  ytdlpArgs.push("-o", outputTemplate);
  if (noPlaylist) {
    ytdlpArgs.push("--no-playlist");
  }
  if (cookiesFromBrowser) {
    ytdlpArgs.push("--cookies-from-browser", cookiesFromBrowser);
  }
  if (section) {
    ytdlpArgs.push("--download-sections", `*${section.start}-${section.end ?? "inf"}`, "--force-keyframes-at-cuts");
  }
  if (json) {
    ytdlpArgs.push("--print", RESULT_TEMPLATE);
  } else if (!progress) {
    ytdlpArgs.push("--no-progress");
  }
  ytdlpArgs.push(...passthrough, url);
  return ytdlpArgs;
}

function measureDuration(file) {
  const res = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  const seconds = Number.parseFloat(res.stdout);
  return res.status === 0 && Number.isFinite(seconds) ? Math.round(seconds * 100) / 100 : null;
}

function parseResults(stdout, section = null) {
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .map((line) => {
      const info = JSON.parse(line);
      const exists = fs.existsSync(info.filepath);
      return {
        file: info.filepath,
        title: info.title ?? null,
        duration: exists ? measureDuration(info.filepath) : null,
        source_duration: info.duration ?? null,
        ...(section ? { section } : {}),
        bytes: exists ? fs.statSync(info.filepath).size : null,
        id: info.id ?? null,
        url: info.webpage_url ?? null,
        site: info.extractor ?? null,
      };
    });
}

function explainFailure(stderr) {
  const lines = stderr.split("\n").map((line) => line.trim()).filter(Boolean);
  const errorLine = [...lines].reverse().find((line) => line.startsWith("ERROR:")) ?? lines.at(-1) ?? "yt-dlp failed";
  const error = errorLine.replace(/^ERROR:\s*/, "");
  const hint = FAILURE_HINTS.find(([pattern]) => pattern.test(error))?.[1] ?? null;
  return { error, hint };
}

function hasYtDlp() {
  const res = spawnSync("yt-dlp", ["--version"], { stdio: "ignore" });
  return res.status === 0;
}

function getOpenCommand(dir, platform = process.platform) {
  if (platform === "darwin") {
    return { command: "open", args: [dir] };
  }
  if (platform === "win32") {
    return { command: "explorer", args: [dir] };
  }
  return { command: "xdg-open", args: [dir] };
}

function openFolder(dir) {
  const { command, args } = getOpenCommand(dir);
  const res = spawnSync(command, args, { stdio: "ignore" });
  return !res.error && (res.status === 0 || process.platform === "win32");
}

function printHelp() {
  process.stdout.write(
    `${theme.title("grabit")}\n` +
      `${theme.caption("A tiny Logbook-flavored deckhand for yt-dlp.")}\n\n` +
      "Usage: grabit <URL> [options] [-- YT_DLP_OPTIONS...]\n" +
      "       grabit             Guided flow (in a terminal, when no URL is given)\n" +
      "\n" +
      "Options:\n" +
      "  --video                 Download video instead of extracting MP3\n" +
      "  --mp4                   Video as H.264/AAC MP4 that plays anywhere (implies --video)\n" +
      "  -o, --output DIR        Output directory (default: ~/Downloads)\n" +
      "  --section START-END     Download only that part, cut precisely: 1:30-2:05, 90-125, 1:30- (to end)\n" +
      "  --json                  Print one JSON result: {ok, files:[{file,title,duration,source_duration,section,bytes,id,url,site}]}\n" +
      "                          or {ok:false, error, hint}; nothing else goes to stdout\n" +
      "  --cookies-from-browser NAME  Use browser cookies (e.g. chrome) for 403s or sign-in walls\n" +
      "  --playlist              Allow playlist downloads (default: single item)\n" +
      "  --no-open               Don't open the output folder when finished\n" +
      "  -i, --interactive       Start the guided flow\n" +
      "  -h, --help              Show help\n" +
      "  -- ...                  Pass everything after -- to yt-dlp; it wins over grabit's defaults\n" +
      "\n" +
      "Outside a terminal grabit never prompts, opens no folder and shows no progress bar.\n" +
      "Example: grabit URL --video --json -- -f \"bv*[height<=720]+ba\" --embed-subs\n"
  );
}

function formatPrompt(message, initial = "") {
  const suffix = initial ? ` ${theme.caption(`(${initial})`)}` : "";
  return `${theme.label(message)}${suffix}: `;
}

function formatSummary({ url, outputDir, createOutput, allowPlaylist, cookieBrowser, video = false }, options = {}) {
  const rows = [
    ["URL", url],
    ["Format", video ? "Video (best available)" : "Audio (MP3)"],
    ["Output", `${outputDir}${createOutput ? " (will create)" : ""}`],
    ["Playlist", allowPlaylist ? "allowed" : "single video only"],
    ["Cookies", cookieBrowser || "none"],
  ];
  const body = rows
    .map(([label, value]) => `${theme.label(label, options)}: ${theme.value(value, options)}`)
    .join("\n");

  return `${theme.title("Voyage plan", options)}\n${body}`;
}

async function promptForDownload(args) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  async function ask(message, initial = "") {
    const answer = await rl.question(formatPrompt(message, initial));
    return answer.trim() || initial;
  }

  async function askRequired(message, initial = "") {
    while (true) {
      const answer = await ask(message, initial);
      if (answer.trim()) {
        return answer.trim();
      }
      process.stdout.write("Please enter a value.\n");
    }
  }

  async function confirm(message, initial = true) {
    const hint = initial ? "Y/n" : "y/N";
    while (true) {
      const answer = (await rl.question(formatPrompt(message, hint))).trim().toLowerCase();
      if (!answer) {
        return initial;
      }
      if (answer === "y" || answer === "yes") {
        return true;
      }
      if (answer === "n" || answer === "no") {
        return false;
      }
      process.stdout.write("Please answer yes or no.\n");
    }
  }

  async function select(message, choices, initialIndex = 0) {
    process.stdout.write(`${theme.label(message)}\n`);
    choices.forEach((choice, index) => {
      const marker = index === initialIndex ? theme.accent("*") : " ";
      process.stdout.write(` ${marker} ${index + 1}. ${choice.title}\n`);
    });

    while (true) {
      const answer = await rl.question(formatPrompt(`Choose 1-${choices.length}`, String(initialIndex + 1)));
      const selected = answer.trim() ? Number(answer) - 1 : initialIndex;
      if (Number.isInteger(selected) && choices[selected]) {
        return choices[selected].value;
      }
      process.stdout.write("Please choose one of the listed options.\n");
    }
  }

  process.stdout.write(
    `\n${theme.title("grabit guided setup")}\n` +
      `${theme.caption("Charting the cleanest path from link to audio or video.")}\n\n`
  );

  try {
    const url = await askRequired("Video URL (YouTube, X, or another supported site)", args.url || "");
    const video = await select("Download format", [
      { title: "Audio (MP3)", value: false },
      { title: "Video (best available)", value: true },
    ], args.video ? 1 : 0);
    const output = await askRequired("Save files to", args.output || DEFAULT_ARGS.output);
    const allowPlaylist = await confirm("Allow playlist downloads?", !args.noPlaylist);
    const cookieChoices = [
      { title: "No cookies", value: "" },
      { title: "Chrome", value: "chrome" },
      { title: "Firefox", value: "firefox" },
      { title: "Brave", value: "brave" },
      { title: "Edge", value: "edge" },
      { title: "Safari", value: "safari" },
      { title: "Custom browser name", value: "custom" },
    ];
    const initialCookieIndex = Math.max(
      0,
      cookieChoices.findIndex((choice) => choice.value === args.cookiesFromBrowser)
    );
    const cookieChoice = await select("Use browser cookies?", cookieChoices, initialCookieIndex);
    const cookieBrowser =
      cookieChoice === "custom"
        ? await askRequired("Browser name for yt-dlp")
        : cookieChoice || null;
    const outputDir = path.resolve(output);
    const exists = fs.existsSync(outputDir);
    let createOutput = false;

    if (!exists) {
      createOutput = await confirm(`Create output folder ${outputDir}?`, true);
      if (!createOutput) {
        process.stdout.write("Canceled.\n");
        process.exit(0);
      }
    } else if (!fs.statSync(outputDir).isDirectory()) {
      die(`output path is not a directory: ${outputDir}`);
    }

    process.stdout.write(
      `\n${formatSummary({ url, outputDir, createOutput, allowPlaylist, cookieBrowser, video })}\n\n`
    );

    const ready = await confirm("Start download?", true);
    if (!ready) {
      process.stdout.write("Canceled.\n");
      process.exit(0);
    }

    if (createOutput) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    return {
      url,
      output: outputDir,
      noPlaylist: !allowPlaylist,
      cookiesFromBrowser: cookieBrowser,
      video,
      mp4: args.mp4 && video,
      section: args.section,
      json: false,
      open: args.open,
      passthrough: args.passthrough,
    };
  } finally {
    rl.close();
  }
}

async function main(argv = process.argv) {
  const ownArgs = argv.slice(2);
  const passthroughStart = ownArgs.indexOf("--");
  jsonMode = (passthroughStart === -1 ? ownArgs : ownArgs.slice(0, passthroughStart)).includes("--json");
  const args = parseArgs(argv);

  if (args.json && (args.interactive || !args.url)) {
    die("--json needs a URL and can't be combined with the guided flow");
  }

  if (args.interactive && !process.stdin.isTTY) {
    die("interactive mode requires a terminal");
  }

  if (args.help || !args.url) {
    if (args.help) {
      printHelp();
      process.exit(0);
    }
    if (!args.interactive && !process.stdin.isTTY) {
      printHelp();
      process.exit(1);
    }
  }

  const download = args.interactive || !args.url ? await promptForDownload(args) : args;
  const outputDir = path.resolve(download.output);
  if (!fs.existsSync(outputDir) || !fs.statSync(outputDir).isDirectory()) {
    die(`output directory does not exist: ${outputDir}`);
  }

  if (!hasYtDlp()) {
    die("yt-dlp not found on PATH. Install yt-dlp to continue.");
  }

  const interactiveTerminal = Boolean(process.stdout.isTTY);
  const ytdlpArgs = buildYtDlpArgs({
    url: download.url,
    outputDir,
    noPlaylist: download.noPlaylist,
    cookiesFromBrowser: download.cookiesFromBrowser,
    video: download.video,
    mp4: download.mp4,
    json: download.json,
    progress: interactiveTerminal,
    passthrough: download.passthrough,
    section: download.section,
  });

  if (download.json) {
    const res = spawnSync("yt-dlp", ytdlpArgs, { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 });
    if (res.status !== 0) {
      const { error, hint } = explainFailure(res.stderr || "");
      die(error, res.status || 1, hint);
    }
    const files = parseResults(res.stdout || "", download.section);
    if (files.length === 0) {
      die("yt-dlp finished without reporting a downloaded file", 1, "A passthrough option may have skipped the download (e.g. --simulate).");
    }
    process.stdout.write(`${JSON.stringify({ ok: true, kind: download.video ? "video" : "audio", files })}\n`);
    return;
  }

  const res = spawnSync("yt-dlp", ytdlpArgs, { stdio: "inherit" });
  if (res.status !== 0) {
    die("yt-dlp failed (see its error above)", res.status || 1, "Run with --json for a summarized error and hint.");
  }

  const shouldOpen = download.open ?? interactiveTerminal;
  if (shouldOpen && !openFolder(outputDir)) {
    process.stderr.write(`${theme.warning("warning")}: could not open ${outputDir}\n`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    die(error.message || String(error));
  });
}

module.exports = {
  buildYtDlpArgs,
  explainFailure,
  formatSummary,
  getOpenCommand,
  main,
  parseArgs,
  parseResults,
  parseSection,
  theme,
};
