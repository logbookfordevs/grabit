#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const os = require("os");
const readline = require("readline/promises");
const { spawnSync } = require("child_process");

const { version } = require("./package.json");
const { doctor, hasFfmpeg } = require("./lib/doctor");
const { GrabitError } = require("./lib/errors");
const { freeName, remember, untouchedSources } = require("./lib/ledger");
const { onPath } = require("./lib/platform");
const { setup } = require("./lib/setup");
const { update } = require("./lib/update");
const { formatSize, installModel, listModels } = require("./lib/models");
const { clipStart, codecs, cutClip, extractFrames, hasFfprobe, hasVideo, makeSheets, measureDuration, dimensions, overviewFps, pictureFilters, playsAnywhere, tagClip } = require("./lib/media");
const {
  captionLanguages,
  collapseRepeats,
  cuesInWindow,
  detectLanguage,
  findWhisperModel,
  formatSrt,
  parseSrt,
  pickCaptions,
  transcribeWithWhisper,
} = require("./lib/transcript");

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
};

const VALUE_OPTIONS = ["--output", "--section", "--frames", "--crop", "--zoom", "--max-res", "--lang", "--cookies-from-browser"];
const FLAG_OPTIONS = ["--video", "--mp4", "--transcript", "--captions-only", "--sheet", "--info", "--json", "--playlist", "--no-playlist", "--no-open", "--interactive", "--help", "--version"];
const CLIP_NAME = / \((\d+h)?\d+m\d\d(\.\d+)?s-((\d+h)?\d+m\d\d(\.\d+)?s|end)\)( crop)?$/;

const OVERVIEW_RES = 720;
const STILLS_RES = 1080;
const DOUBTFUL_LANGUAGE = 0.6;

const RESULT_TEMPLATE = "after_move:%(.{id,fulltitle,title,duration,webpage_url,extractor,filepath})j";
const GLOB_CHARACTERS = "[\\[\\]*?]";

const FAILURE_HINTS = [
  [/HTTP Error 403|Sign in to confirm|login required|cookies/i, "Retry with --cookies-from-browser chrome; if it persists, update yt-dlp (brew upgrade yt-dlp, or yt-dlp -U for the official download)."],
  [/HTTP Error 404|Unable to download webpage/i, "Check the URL; the page wasn't found or couldn't be reached."],
  [/Unsupported URL/i, "The site isn't supported by yt-dlp; check the link points at the media page."],
  [/Requested format is not available/i, "Drop custom -f/-S passthrough options or try without --mp4."],
  [/(ffmpeg|ffprobe).*(not found|not installed)/i, "Install ffmpeg (brew install ffmpeg); it's needed for MP3 and merging video."],
  [/(Video|video is) unavailable|Private video|removed/i, "The media is unavailable from here; it may be private, removed or region-locked."],
];

const supportsColor = !process.env.NO_COLOR && Boolean(process.stdout.isTTY);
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

function splitAssignments(argv) {
  const end = argv.indexOf("--");
  const own = end === -1 ? argv : argv.slice(0, end);
  const split = own.flatMap((arg) => {
    const option = VALUE_OPTIONS.find((name) => arg.startsWith(`${name}=`));
    return option ? [option, arg.slice(option.length + 1)] : [arg];
  });
  return end === -1 ? split : [...split, ...argv.slice(end)];
}

function argumentHint(arg, args) {
  if (args.sheet && /^\d+$/.test(arg)) {
    return "--sheet takes no number: alone it makes an overview; add --frames FPS for more stills.";
  }
  const name = arg.split("=")[0];
  const close = [...VALUE_OPTIONS, ...FLAG_OPTIONS].find((option) => name.length > 3 && (option.startsWith(name) || name.startsWith(option)));
  return close ? `Did you mean ${close}?` : "Run grabit --help for the options.";
}

function parseArgs(argv) {
  const args = { ...DEFAULT_ARGS };
  const rest = splitAssignments(argv.slice(2));
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--") {
      args.passthrough = rest.slice(i + 1);
      break;
    }
    if ((arg === "-o" || VALUE_OPTIONS.includes(arg)) && (!rest[i + 1] || rest[i + 1].startsWith("-"))) {
      die(`${arg} needs a value (got ${rest[i + 1] ?? "nothing"})`, 1, "Run grabit --help for the options.");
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
      args.keepVideo = true;
      continue;
    }
    if (arg === "--mp4") {
      args.mp4 = true;
      args.video = true;
      args.keepVideo = true;
      continue;
    }
    if (arg === "--section") {
      i += 1;
      args.section = parseSection(rest[i]);
      continue;
    }
    if (arg === "--transcript") {
      args.transcript = true;
      continue;
    }
    if (arg === "--captions-only") {
      args.captionsOnly = true;
      continue;
    }
    if (arg === "--frames") {
      i += 1;
      const fps = rest[i] === "changes" ? "changes" : Number(rest[i]);
      if (fps !== "changes" && !(fps > 0 && Number.isFinite(fps))) {
        die(`--frames expects frames per second, like 2 or 12, or the word changes (got ${rest[i] ?? "nothing"})`);
      }
      args.frames = fps;
      args.video = true;
      continue;
    }
    if (arg === "--crop") {
      i += 1;
      args.crop = parseCrop(rest[i]);
      continue;
    }
    if (arg === "--zoom") {
      i += 1;
      const zoom = Number(rest[i]);
      if (!(zoom > 0 && zoom <= 8)) {
        die(`--zoom expects a factor up to 8, like 2 or 3 (got ${rest[i] ?? "nothing"})`);
      }
      args.zoom = zoom;
      continue;
    }
    if (arg === "--max-res") {
      i += 1;
      const res = Number(/^(\d+)p?$/.exec(rest[i] ?? "")?.[1]);
      if (!(res > 0)) {
        die(`--max-res expects a resolution, like 720 or 1080 (got ${rest[i] ?? "nothing"})`);
      }
      args.maxRes = res;
      continue;
    }
    if (arg === "--info") {
      args.info = true;
      continue;
    }
    if (arg === "--sheet") {
      args.sheet = true;
      args.video = true;
      continue;
    }
    if (arg === "--lang") {
      i += 1;
      if (!rest[i]) {
        die("--lang requires a language code, like en or pt");
      }
      args.lang = rest[i];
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
    die(`unknown argument: ${arg}`, 1, argumentHint(arg, args));
  }
  return args;
}

function parseCrop(value) {
  const parts = (value ?? "").split(",");
  const valid = parts.length === 4 && parts.every((part) => /^(\d+|\d+(\.\d+)?%)$/.test(part));
  const [x, y, width, height] = valid ? parts.map((part) => (part.endsWith("%") ? part : Number(part))) : [];
  if (!(parseFloat(width) > 0 && parseFloat(height) > 0)) {
    die(`--crop expects X,Y,WIDTH,HEIGHT in pixels or percentages, like 0,400,1280,200 or 0,75%,100%,25% (got ${value ?? "nothing"})`);
  }
  return { x, y, width, height };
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
  const [whole, fraction] = (Math.round(seconds * 1000) / 1000).toString().split(".").map((part, i) => (i ? `.${part}` : Number(part)));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const sec = `${String(whole % 60).padStart(2, "0")}${fraction ?? ""}`;
  return h ? `${h}h${String(m).padStart(2, "0")}m${sec}s` : `${m}m${sec}s`;
}

function sectionLabel({ start, end }) {
  return `(${formatTimeLabel(start)}-${end === null ? "end" : formatTimeLabel(end)})`;
}

function buildYtDlpArgs({
  url,
  outputDir,
  noPlaylist,
  cookiesFromBrowser,
  video = false,
  mp4 = false,
  quiet = false,
  progress = true,
  passthrough = [],
  section = null,
  resultsFile = null,
  captions = null,
  skipMedia = false,
  maxRes = null,
  suffix = "",
}) {
  // A limited download gets its own name, or a later full one would be skipped as already there.
  const limit = maxRes ? ` (max ${maxRes}p)` : "";
  const name = `%(title)s${suffix}${limit}${section ? ` ${sectionLabel(section)}` : ""}.%(ext)s`;
  const outputTemplate = path.join(outputDir.replaceAll("%", "%%"), name);
  const ytdlpArgs = video || skipMedia
    ? []
    : ["-x", "--audio-format", "mp3", "--audio-quality", "0"];

  const res = maxRes ? `res:${maxRes}` : "res";
  if (video && mp4 && !skipMedia) {
    // Above 1080 sites rarely have H.264, and converting 4K here would take far longer than it is worth.
    const sort = maxRes && maxRes < 1080 ? `${res},vcodec:h264` : `vcodec:h264,${res}`;
    ytdlpArgs.push("-S", `${sort},acodec:aac`, "--merge-output-format", "mp4", "--remux-video", "mp4");
  } else if (video && maxRes && !skipMedia) {
    ytdlpArgs.push("-S", res);
  }
  ytdlpArgs.push("-o", outputTemplate, "--replace-in-metadata", "title", GLOB_CHARACTERS, "_");
  if (noPlaylist) {
    ytdlpArgs.push("--no-playlist");
  }
  if (cookiesFromBrowser) {
    ytdlpArgs.push("--cookies-from-browser", cookiesFromBrowser);
  }
  if (section && !skipMedia) {
    ytdlpArgs.push("--download-sections", `*${section.start}-${section.end ?? "inf"}`, "--force-keyframes-at-cuts");
  }
  if (captions) {
    ytdlpArgs.push(
      captions.source === "auto-captions" ? "--write-auto-subs" : "--write-subs",
      "--sub-langs", captions.lang,
      "--convert-subs", "srt",
      "-o", `subtitle:${path.join(captions.dir, "captions.%(ext)s")}`
    );
  }
  if (skipMedia) {
    ytdlpArgs.push("--skip-download");
  }
  if (resultsFile) {
    ytdlpArgs.push("--print-to-file", RESULT_TEMPLATE, resultsFile);
  }
  if (quiet) {
    ytdlpArgs.push("--quiet", "--no-progress");
  } else if (!progress) {
    ytdlpArgs.push("--no-progress");
  }
  ytdlpArgs.push(...passthrough, url);
  return ytdlpArgs;
}

// The file keeps the range that was asked for in its name; the JSON says where it really ends.
function clampSection(section, duration) {
  return duration && section.end > duration ? { ...section, end: duration } : section;
}

function describeFile(file, extra) {
  const exists = fs.existsSync(file);
  return {
    file,
    title: extra.title ?? null,
    duration: exists ? measureDuration(file) : null,
    ...(exists ? dimensions(file) : null),
    codecs: exists ? codecs(file) : [],
    source_duration: extra.source_duration ?? null,
    ...(extra.section ? { section: clampSection(extra.section, extra.source_duration) } : {}),
    bytes: exists ? fs.statSync(file).size : null,
    id: extra.id ?? null,
    url: extra.url ?? null,
    site: extra.site ?? null,
  };
}

function parseResults(text, section = null) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .map((line) => {
      const info = JSON.parse(line);
      return describeFile(info.filepath, {
        title: info.fulltitle ?? info.title,
        source_duration: info.duration,
        section,
        id: info.id,
        url: info.webpage_url,
        site: info.extractor,
      });
    });
}

function explainFailure(stderr) {
  const lines = stderr.split("\n").map((line) => line.trim()).filter(Boolean);
  const errorLine = [...lines].reverse().find((line) => line.startsWith("ERROR:")) ?? lines.at(-1) ?? "yt-dlp failed";
  const error = errorLine.replace(/^ERROR:\s*/, "");
  const hint = FAILURE_HINTS.find(([pattern]) => pattern.test(error))?.[1] ?? null;
  return { error, hint };
}

function safeName(value) {
  return value.replace(/[\\/:*?"<>|[\]\u0000-\u001f]/g, "_").trim() || "media";
}

function stemOf(file) {
  return path.join(path.dirname(file), path.basename(file, path.extname(file)));
}

function isUrl(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

let runtimeArgs;

// YouTube needs a JavaScript runtime, and yt-dlp only looks for deno unless told about another.
function javascriptRuntime() {
  runtimeArgs ??=
    !onPath("deno") && /--js-runtimes/.test(spawnSync("yt-dlp", ["--help"], { encoding: "utf8" }).stdout ?? "")
      ? ["--js-runtimes", `node:${process.execPath}`]
      : [];
  return runtimeArgs;
}

function runYtDlp(args, { quiet }) {
  const res = spawnSync("yt-dlp", [...javascriptRuntime(), ...args], quiet ? { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 } : { stdio: "inherit" });
  if (res.status !== 0) {
    if (!quiet) {
      throw new GrabitError("yt-dlp failed (see its error above)", "Run with --json for a summarized error and hint.");
    }
    const { error, hint } = explainFailure(res.stderr || "");
    throw new GrabitError(error, hint);
  }
  return res;
}

function readMetadata(download) {
  const args = ["-J", "--no-playlist", ...(download.cookiesFromBrowser ? ["--cookies-from-browser", download.cookiesFromBrowser] : []), ...download.passthrough, download.url];
  const res = runYtDlp(args, { quiet: true });
  return JSON.parse(res.stdout.split("\n").findLast((line) => line.startsWith("{")));
}

function missingCaptions(available, lang) {
  if (available.length === 0) {
    return new GrabitError("this video has no captions", "Use --transcript to transcribe it locally with whisper.");
  }
  const list = available.join(", ");
  if (lang) {
    return new GrabitError(`no ${lang} captions; this video has captions in ${list}`, `Pass --lang with one of: ${list}.`);
  }
  return new GrabitError(
    `this video has captions in ${list} but doesn't say which language it speaks`,
    `Pass --lang with one of: ${list}. --transcript can also detect the spoken language from the audio.`
  );
}

function downloadCaptions(download, outputDir, work, choice) {
  runYtDlp(
    buildYtDlpArgs({
      url: download.url,
      outputDir,
      noPlaylist: true,
      cookiesFromBrowser: download.cookiesFromBrowser,
      quiet: true,
      passthrough: download.passthrough,
      captions: { ...choice, dir: work },
      skipMedia: true,
    }),
    { quiet: true }
  );
}

function whisperModelProblem() {
  try {
    findWhisperModel();
    return null;
  } catch (error) {
    return error;
  }
}

// With captions on the site, naming a language needs no model at all.
function offerSiteCaptions(problem, available, message = problem.message) {
  if (available.length === 0) {
    return problem;
  }
  return new GrabitError(message, `Pass --lang with one of: ${available.join(", ")} to use the site's captions. Or, for whisper: ${problem.hint}`);
}

// Hears 30s from the middle of what was asked for, where intros and jingles are less likely.
function hearLanguage(download, work, duration) {
  const sample = fs.mkdtempSync(path.join(work, "sample-"));
  const resultsFile = path.join(sample, "results.jsonl");
  const from = download.section?.start ?? 0;
  const to = Math.min(download.section?.end ?? Infinity, duration ?? Infinity);
  const start = Number.isFinite(to) ? from + Math.max(0, Math.floor((to - from - 30) / 2)) : from;
  const end = Math.min(to, start + 30);
  try {
    findWhisperModel();
    runYtDlp(
      buildYtDlpArgs({
        url: download.url,
        outputDir: sample,
        noPlaylist: true,
        cookiesFromBrowser: download.cookiesFromBrowser,
        quiet: true,
        passthrough: download.passthrough,
        section: { start, end },
        resultsFile,
      }),
      { quiet: true }
    );
    const [audio] = parseResults(fs.readFileSync(resultsFile, "utf8"));
    return audio ? detectLanguage(audio.file) : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(sample, { recursive: true, force: true });
  }
}

function describeMedia(download, local, source) {
  if (local) {
    const duration = measureDuration(source);
    if (duration === null) {
      throw unreadableMedia(source);
    }
    return { title: path.basename(source, path.extname(source)), duration, ...dimensions(source), language: null, captions: [], id: null, url: null, site: "local" };
  }
  const info = readMetadata(download);
  return {
    title: info.title ?? null,
    duration: info.duration ?? null,
    ...(info.width && info.height ? { width: info.width, height: info.height } : {}),
    language: info.language ?? null,
    captions: captionLanguages(info),
    id: info.id ?? null,
    url: info.webpage_url ?? download.url,
    site: info.extractor ?? null,
  };
}

function languageDoubt({ heard, noSpeech, whispered }) {
  if (noSpeech) {
    return `no clear speech found, maybe only music or other sounds, so ${whispered ? "the transcript" : "the language"} may be wrong.${heard ? " Pass --lang if you know the language." : ""}`;
  }
  return heard && heard.confidence < DOUBTFUL_LANGUAGE
    ? `whisper wasn't sure the speech is in "${heard.language}" (confidence ${heard.confidence.toFixed(2)}); if that's wrong, pass --lang.`
    : null;
}

function printInfo({ title, duration, width, height, language, captions }) {
  const rows = [
    ["title", title],
    ["duration", duration === null ? "unknown" : `${duration}s`],
    ...(width ? [["size", `${width}x${height}`]] : []),
    ["language", language ?? "not stated"],
    ["captions", captions.join(", ") || "none"],
  ];
  process.stdout.write(`${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\n`);
}

function clockTime(seconds) {
  const tenths = Math.round(seconds * 10);
  const rest = (tenths % 600) / 10;
  return `${Math.floor(tenths / 600)}:${rest < 10 ? "0" : ""}${rest}`;
}

function assertSectionStarts(section, duration) {
  if (section && duration && section.start >= duration) {
    throw new GrabitError(`--section starts at ${clockTime(section.start)}, but the video is ${clockTime(duration)} long`, "Pick a start before the end.");
  }
}

// yt-dlp only reports an ffmpeg exit code for a section past the end, so ask for the duration afterwards.
function downloadSection(download, run) {
  try {
    return run();
  } catch (error) {
    if (download.section) {
      let duration = null;
      try {
        duration = readMetadata(download).duration;
      } catch {}
      assertSectionStarts(download.section, duration);
    }
    throw error;
  }
}

function unreadableMedia(source) {
  return hasFfprobe()
    ? new GrabitError(`not a media file ffprobe can read: ${source}`, "Check that the file is complete audio or video.")
    : new GrabitError("ffprobe not found on PATH", "Install ffmpeg (brew install ffmpeg).");
}

// The id alone isn't enough: for direct links it is just the file name.
function sourceOf({ site, id, url }) {
  return url ?? `${site}:${id}`;
}

// The same media asked for in another format is another file.
function versionOf(download, entry) {
  return [sourceOf(entry), ...(download.mp4 ? ["mp4"] : []), ...download.passthrough].join(" ");
}

// yt-dlp keeps any file that already has the name, even one from another link, so those get the id in theirs.
function fetchOwnFiles(download, outputDir, fetchFiles) {
  const taken = new Set();
  const fetchFresh = (options) => {
    const before = untouchedSources(outputDir);
    const isForeign = (entry) => taken.has(entry.file) || (before.has(entry.file) && before.get(entry.file) !== versionOf(download, entry));
    return fetchFiles(options).map((entry) => {
      const foreign = isForeign(entry);
      taken.add(entry.file);
      return { entry, foreign };
    });
  };

  return fetchFresh().map(({ entry: first, foreign }) => {
    for (let attempt = 1; foreign && attempt <= 20; attempt += 1) {
      const [again] = fetchFresh({ url: first.url ?? download.url, noPlaylist: true, suffix: attempt > 1 ? ` (%(id)s ${attempt})` : " (%(id)s)" });
      if (again && !again.foreign) {
        return again.entry;
      }
    }
    if (foreign) {
      throw new GrabitError(`another file is already named ${path.basename(first.file)}`, "Pass a different folder with -o.");
    }
    return first;
  });
}

function fetchFromUrl(download, outputDir, work, { quiet, progress }) {
  const wantsCaptions = download.transcript || download.captionsOnly;
  const info = wantsCaptions ? readMetadata(download) : null;
  const available = info ? captionLanguages(info) : [];
  let choice = info ? pickCaptions(info, download.lang) : null;
  let heard = null;
  if (download.captionsOnly && !choice) {
    const unstated = !download.lang && !info.language && available.length > 0;
    heard = unstated ? hearLanguage(download, work, info.duration) : null;
    choice = heard ? pickCaptions(info, heard.language) : null;
    if (!choice) {
      const problem = unstated ? whisperModelProblem() : null;
      if (problem) {
        const message = process.env.GRABIT_WHISPER_MODEL ? problem.message : "no whisper model found to detect the video's language";
        throw offerSiteCaptions(problem, available, message);
      }
      throw missingCaptions(available, download.lang);
    }
    choice.detectedBy = "whisper";
  }

  const resultsFile = path.join(work, "results.jsonl");
  const fetchFiles = ({ url = download.url, noPlaylist = download.noPlaylist, suffix = "" } = {}) => {
    fs.rmSync(resultsFile, { force: true });
    downloadSection(download, () => runYtDlp(
      buildYtDlpArgs({
        url,
        outputDir,
        noPlaylist,
        suffix,
        cookiesFromBrowser: download.cookiesFromBrowser,
        video: download.video,
        mp4: download.mp4,
        quiet,
        progress,
        passthrough: download.passthrough,
        maxRes: download.maxRes ?? lookingRes(download),
        section: download.section,
        resultsFile: download.captionsOnly ? null : resultsFile,
        captions: choice ? { ...choice, dir: work } : null,
        skipMedia: download.captionsOnly,
      }),
      { quiet }
    ));
    return download.captionsOnly ? [] : parseResults(fs.existsSync(resultsFile) ? fs.readFileSync(resultsFile, "utf8") : "", download.section);
  };
  const files = fetchOwnFiles(download, outputDir, fetchFiles);
  assertSectionStarts(download.section, files[0]?.source_duration ?? info?.duration);
  for (const entry of files) {
    if (download.section && entry.duration === null && hasFfprobe()) {
      fs.rmSync(entry.file, { force: true });
      throw new GrabitError(`nothing to save in --section from ${clockTime(download.section.start)}`, "The media probably ends before that; check its duration with --info.");
    }
    if (download.mp4 && hasFfmpeg() && hasVideo(entry.file) && !playsAnywhere(entry.file)) {
      const target = `${stemOf(entry.file)}.mp4`;
      cutClip(entry.file, target, null, { video: true });
      if (target !== entry.file) {
        fs.rmSync(entry.file);
      }
      Object.assign(entry, { file: target, codecs: codecs(target) });
    }
    if (download.section) {
      tagClip(entry.file, download.section.start);
    }
    entry.bytes = fs.existsSync(entry.file) ? fs.statSync(entry.file).size : null;
    if (entry.bytes !== null) {
      remember(entry.file, versionOf(download, entry));
    }
  }
  if (!download.captionsOnly && files.length === 0) {
    throw new GrabitError("yt-dlp finished without reporting a downloaded file", "A passthrough option may have skipped the download (e.g. --simulate).");
  }

  if (download.transcript && !choice && !download.lang && !info.language && available.length > 0) {
    heard = detectLanguage(files[0].file);
    choice = heard ? pickCaptions(info, heard.language) : null;
    if (choice) {
      choice.detectedBy = "whisper";
      downloadCaptions(download, outputDir, work, choice);
    }
  }

  const captionsFile = fs.readdirSync(work).find((name) => name.endsWith(".srt"));
  if (choice && !captionsFile) {
    throw new GrabitError(`yt-dlp didn't save the ${choice.lang} captions`);
  }
  const label = download.section ? ` ${sectionLabel(download.section)}` : "";
  const stem = files[0] ? stemOf(files[0].file) : path.join(outputDir, `${safeName(info.title || info.id || "captions")}${label}`);
  const origin = files[0] ? sourceOf(files[0]) : info.webpage_url ?? download.url;
  return { files, stem, origin, available, heard, captions: captionsFile ? { ...choice, file: path.join(work, captionsFile) } : null };
}

function onlyLooks({ sheet, frames, keepVideo }) {
  return Boolean((sheet || frames) && !keepVideo);
}

// On a file that is already here, looking and listening leave no clip behind.
function onlyStudies(download) {
  return onlyLooks(download) || Boolean(download.transcript && !download.keepVideo);
}

// A video fetched only to be looked at doesn't need 4K, and a sheet on its own shrinks every still.
function lookingRes(download) {
  const { frames, crop, zoom } = download;
  if (!onlyLooks(download)) {
    return null;
  }
  return frames || crop || zoom ? STILLS_RES : OVERVIEW_RES;
}

// With --frames or --sheet the crop belongs to the stills, so the video is left as it is.
function cropsClip(download) {
  return Boolean((download.crop || download.zoom) && !download.frames && !download.sheet);
}

function cropClip(source, stem, window, download, origin) {
  const version = `${origin} ${JSON.stringify([download.crop, download.zoom])}`;
  const target = freeName(`${stem} crop`, ".mp4", version);
  cutClip(source, target, window, { video: true, filters: pictureFilters(source, download) });
  remember(target, version);
  return target;
}

function useLocalFile(download, outputDir, source) {
  const title = path.basename(source, path.extname(source));
  const sourceDuration = measureDuration(source);
  if (sourceDuration === null) {
    throw unreadableMedia(source);
  }
  assertSectionStarts(download.section, sourceDuration);

  const stem = path.join(outputDir, download.section ? `${safeName(title)} ${sectionLabel(download.section)}` : safeName(title));
  let media = source;
  if (cropsClip(download)) {
    media = cropClip(source, stem, download.section, download, source);
  } else if (download.section && !onlyStudies(download)) {
    const video = download.video && hasVideo(source);
    media = freeName(stem, video ? ".mp4" : ".mp3", source);
    cutClip(source, media, download.section, { video });
    remember(media, source);
  } else if (download.mp4 && hasVideo(source) && !playsAnywhere(source)) {
    media = freeName(stem, ".mp4", source);
    cutClip(source, media, null, { video: true });
    remember(media, source);
  }
  const files = [describeFile(media, { title, source_duration: sourceDuration, section: download.section, site: "local" })];
  return { files, stem, origin: source, window: media === source ? download.section : null, captions: null };
}

function writeTranscript(download, fetched) {
  const offset = download.section?.start ?? 0;
  const target = freeName(fetched.stem, ".srt", fetched.origin);
  const save = (cues) => {
    fs.writeFileSync(target, formatSrt(cues));
    remember(target, fetched.origin);
  };

  if (fetched.captions) {
    const cues = cuesInWindow(collapseRepeats(parseSrt(fs.readFileSync(fetched.captions.file, "utf8"))), download.section);
    save(cues);
    const detected = fetched.captions.detectedBy ? { language_detected_by: fetched.captions.detectedBy } : {};
    return { file: target, source: fetched.captions.source, language: fetched.captions.lang, ...detected, cues: cues.length };
  }

  const problem = whisperModelProblem();
  if (problem) {
    throw offerSiteCaptions(problem, fetched.available ?? []);
  }
  const media = fetched.files[0].file;
  const { cues, language, heard = null, noSpeech, model } = transcribeWithWhisper(media, { lang: download.lang ?? fetched.heard?.language, offset, window: fetched.window });
  save(cues);
  fetched.heard ??= heard;
  Object.assign(fetched, { noSpeech, whispered: true });
  const detected = fetched.heard ? { language_detected_by: "whisper" } : {};
  return { file: target, source: "whisper", model, language, ...detected, cues: cues.length };
}

function formatClock(seconds) {
  const m = Math.floor(seconds / 60);
  return `${m}:${(seconds - m * 60).toFixed(3).padStart(6, "0")}`;
}

function printReport(result) {
  const lines = result.files.map((file) => `saved: ${file.file}`);
  if (result.transcript) {
    const { file, source, language, cues } = result.transcript;
    lines.push(`transcript: ${file} (${source}, ${language}, ${cues} cues)`);
  }
  if (result.frames) {
    const { dir, count, fps, first, last } = result.frames;
    lines.push(`frames: ${dir} (${count} ${fps === "changes" ? "where the picture changes most" : `at ${fps} fps`}, ${formatClock(first ?? 0)}-${formatClock(last ?? 0)})`);
  }
  for (const { file, columns, rows } of result.sheets ?? []) {
    lines.push(`sheet: ${file} (${columns}x${rows})`);
  }
  if (result.warning) {
    lines.push(`${theme.warning("warning")}: ${result.warning}`);
  }
  if (result.note) {
    lines.push(`note: ${result.note}`);
  }
  process.stdout.write(`\n${theme.title("Delivered")}\n${lines.join("\n")}\n`);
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
      "Usage: grabit <URL or FILE> [options] [-- YT_DLP_OPTIONS...]\n" +
      "       grabit             Guided flow (in a terminal, when no URL is given)\n" +
      "       grabit setup       Install what's missing, asking before each one\n" +
      "                          --yes installs what's required without asking; --all adds whisper\n" +
      "                          and a model; --model NAME picks the model\n" +
      "       grabit doctor      Check yt-dlp, ffmpeg and whisper\n" +
      "       grabit update      Update grabit itself from npm\n" +
      "       grabit models list | install <name>   Whisper models, like large-v3-turbo or base\n" +
      "\n" +
      "Media:\n" +
      "  --video                 Download video instead of extracting MP3\n" +
      "  --mp4                   Video as H.264/AAC MP4 that plays anywhere (implies --video)\n" +
      "  --section START-END     Only that part, cut precisely: 1:30-2:05, 90-125, 1:30- (to end)\n" +
      "  --max-res N             Prefer video no larger than N, like 720 (links). Default for\n" +
      "                          --sheet alone: 720; for --frames: 1080; with --video: no limit\n" +
      "  -o, --output DIR        Output directory (default: ~/Downloads)\n" +
      "\n" +
      "Looking at it:\n" +
      "  --info                  Title, duration, size and caption languages; saves nothing\n" +
      "  --transcript            SRT next to the media: the site's captions, else local whisper\n" +
      "  --captions-only         Just the site's captions, no media (links only; --section works too)\n" +
      "  --lang CODE             Caption/speech language, like en or pt (default: the video's own)\n" +
      "  --frames FPS            JPG stills, FPS per second of video: 15 on a 4s section = 60\n" +
      "  --frames changes        Only the first still and the up to 12 biggest changes; add --crop to watch one spot\n" +
      "                          Saved in \"<name> frames/\", named by time in the original: t000090.750.jpg\n" +
      "  --sheet                 Contact sheet with each time: alone, one overview; with --frames, all of them\n" +
      "  --crop X,Y,W,H          Only that area, pixels or %: 0,75%,100%,25% is the bottom quarter\n" +
      "                          Applies to frames and sheets, else to a --video copy\n" +
      "  --zoom FACTOR           Enlarge the picture, like 2 (same targets as --crop)\n" +
      "\n" +
      "  Times in transcripts and frame names are always the original media's, even with --section.\n" +
      "  A local FILE is used as it is; with --frames, --sheet or --transcript a --section saves no clip,\n" +
      "  unless you add --video.\n" +
      "  Files grabit didn't make are never overwritten: a taken name gets the link's id or a number.\n" +
      "  A saved clip starts again at 0, so pass --section and --sheet together on the original.\n" +
      "\n" +
      "Output and access:\n" +
      "  --json                  One JSON result on stdout: {ok, kind, files, transcript?, frames?, sheets?, note?, warning?}\n" +
      "                          or {ok:false, error, hint}; video files carry width and height\n" +
      "  --cookies-from-browser NAME  Use browser cookies (e.g. chrome) for 403s or sign-in walls\n" +
      "  --playlist              Allow playlist downloads (default: single item)\n" +
      "  --no-open               Don't open the output folder when finished\n" +
      "  -i, --interactive       Start the guided flow\n" +
      "  -h, --help              Show help\n" +
      "  -v, --version           Show the installed version\n" +
      "  -- ...                  Pass everything after -- to yt-dlp; it wins over grabit's defaults\n" +
      "  Filters or analyses grabit lacks: run ffmpeg on the saved file.\n" +
      "\n" +
      "Outside a terminal grabit never prompts, opens no folder and shows no progress bar.\n" +
      "Whisper model: GRABIT_WHISPER_MODEL, else the largest ggml-*.bin in ~/.local/share/whisper/models.\n" +
      "Example: grabit URL --section 1:30-1:40 --frames 12 --sheet --json\n"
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
      transcript: false,
      captionsOnly: false,
      frames: null,
      lang: null,
      crop: args.crop,
      zoom: args.zoom,
      sheet: args.sheet,
      maxRes: args.maxRes,
      keepVideo: args.keepVideo,
    };
  } finally {
    rl.close();
  }
}

function reportInfo(download) {
  const extras = [download.video, download.section, download.transcript, download.captionsOnly, download.frames, download.sheet, download.crop, download.zoom, download.maxRes];
  if (extras.some(Boolean)) {
    die("--info only looks the media up, so it can't be combined with options that save or change it");
  }
  const local = !isUrl(download.url);
  const source = local ? path.resolve(download.url) : null;
  if (local && !fs.existsSync(source)) {
    die(`not a URL or an existing file: ${download.url}`);
  }
  if (!local && !hasYtDlp()) {
    die("yt-dlp not found on PATH", 1, "Install it with brew install yt-dlp.");
  }
  try {
    const info = describeMedia(download, local, source);
    if (download.json) {
      process.stdout.write(`${JSON.stringify({ ok: true, kind: "info", files: [], info })}\n`);
      return;
    }
    printInfo(info);
  } catch (error) {
    if (error instanceof GrabitError) {
      die(error.message, 1, error.hint);
    }
    throw error;
  }
}

function runModels(argv) {
  const [action, ...rest] = argv.filter((arg) => arg !== "--json");
  const usage = "Use `grabit models list` or `grabit models install <name>`.";
  try {
    if (action === "list" && rest.length === 0) {
      const { dir, models, available } = listModels();
      if (jsonMode) {
        process.stdout.write(`${JSON.stringify({ ok: true, kind: "models", dir, models, available })}\n`);
        return;
      }
      const lines = models.map((model) => `${model.used ? "*" : " "} ${model.name}  ${formatSize(model.bytes)}  ${model.file}`);
      const installed = lines.length ? `${lines.join("\n")}\n* = the one grabit uses\n` : `No models in ${dir}.\n`;
      const offers = available.map(({ name, size, use }) => `  ${name}  ${size}  ${use}`);
      process.stdout.write(installed + (offers.length ? `\nTo install (grabit models install <name>):\n${offers.join("\n")}\n` : ""));
      return;
    }
    if (action === "install" && rest.length <= 1) {
      const announce = jsonMode ? undefined : (message) => process.stderr.write(`${message}\n`);
      const model = installModel(rest[0], { showProgress: !jsonMode && Boolean(process.stderr.isTTY), announce });
      if (jsonMode) {
        process.stdout.write(`${JSON.stringify({ ok: true, kind: "models", model })}\n`);
        return;
      }
      process.stdout.write(
        `${model.downloaded ? "installed" : "already installed"}: ${model.file}\n` +
          (model.used ? "grabit will use this model.\n" : "grabit will keep using a larger or explicitly chosen model (see grabit models list).\n")
      );
      return;
    }
    die(usage);
  } catch (error) {
    if (error instanceof GrabitError) {
      die(error.message, 1, error.hint);
    }
    throw error;
  }
}

function runDoctor(argv) {
  if (argv.some((arg) => arg !== "--json")) {
    die("`grabit doctor` takes no options besides --json");
  }
  const report = doctor();
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ok: true, kind: "doctor", ...report })}\n`);
    return;
  }
  const lines = report.checks.map(({ name, found, version, required, fix, for: use }) =>
    found ? `ok       ${name} ${version ?? ""}` : `${required ? "missing " : "optional"} ${name} (for ${use}): ${fix}`
  );
  process.stdout.write(`${lines.join("\n")}\n${report.ready ? "Ready." : "Run grabit setup to install what's missing."}\n`);
}

async function askToInstall(step) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const hint = step.required ? "Y/n" : "y/N";
  const kind = step.required ? "required" : "optional";
  process.stdout.write(`\n${theme.title(step.name)} ${theme.caption(`(${kind}, for ${step.for})`)}\n`);
  try {
    while (true) {
      const answer = (await rl.question(formatPrompt(`Run ${step.command}?`, hint))).trim().toLowerCase();
      if (!answer) {
        return step.required;
      }
      if (["y", "yes", "n", "no"].includes(answer)) {
        return answer.startsWith("y");
      }
      process.stdout.write("Please answer yes or no.\n");
    }
  } finally {
    rl.close();
  }
}

async function runSetup(argv) {
  const usage = "Use `grabit setup [--yes] [--all] [--model NAME] [--json]`.";
  const options = { yes: false, all: false, model: null };
  const rest = splitAssignments(argv).flatMap((arg) => (arg.startsWith("--model=") ? ["--model", arg.slice(8)] : [arg]));
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === "--yes" || rest[i] === "-y") {
      options.yes = true;
    } else if (rest[i] === "--all") {
      options.all = true;
    } else if (rest[i] === "--model" && rest[i + 1] && !rest[i + 1].startsWith("-")) {
      i += 1;
      options.model = rest[i];
    } else if (rest[i] !== "--json") {
      die(usage);
    }
  }
  if (options.all && !options.yes) {
    die("--all goes with --yes", 1, usage);
  }

  const asks = !options.yes && !jsonMode && Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const report = await setup({
    ...options,
    confirm: asks ? askToInstall : null,
    quiet: jsonMode,
    showProgress: !jsonMode && Boolean(process.stderr.isTTY),
    announce: jsonMode ? undefined : (message) => process.stderr.write(`${message}\n`),
  });
  const failed = report.steps.some((step) => step.status === "failed");
  process.exitCode = report.ready && !failed ? 0 : 1;

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify({ ok: !failed, kind: "setup", ...report })}\n`);
    return;
  }
  if (!report.steps.length) {
    process.stdout.write("Everything is already installed.\n");
    return;
  }
  const lines = report.steps.map(({ name, command, required, status, error, note }) => {
    const detail = `${status === "installed" ? "" : `: ${command}`}${error || note ? ` (${error || note})` : ""}`;
    return `${status.padEnd(9)} ${name}${required ? "" : " (optional)"}${detail}`;
  });
  process.stdout.write(`\n${lines.join("\n")}\n`);
  if (!report.manager && report.steps.some((step) => step.command.startsWith("brew "))) {
    process.stdout.write("Homebrew wasn't found. Install it from https://brew.sh first.\n");
  }
  if (report.steps.some((step) => step.status === "planned")) {
    process.stdout.write("Nothing was installed. Run grabit setup --yes, or run it in a terminal to choose.\n");
  }
  process.stdout.write(report.ready ? "Ready.\n" : "Still missing something required; grabit doctor shows what.\n");
}

function runUpdate(argv) {
  if (argv.some((arg) => arg !== "--json")) {
    die("`grabit update` takes no options besides --json");
  }
  try {
    const result = update();
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify({ ok: true, kind: "update", ...result })}\n`);
      return;
    }
    const { from, latest, updated, command, reminder } = result;
    const status = updated
      ? `updated grabit ${from} -> ${latest}`
      : command
        ? `grabit ${latest} is out (you have ${from}). Update with: ${command}`
        : `grabit ${from} is up to date`;
    process.stdout.write(`${status}\n${theme.caption(reminder)}\n`);
  } catch (error) {
    if (error instanceof GrabitError) {
      die(error.message, 1, error.hint);
    }
    throw error;
  }
}

async function main(argv = process.argv) {
  const ownArgs = argv.slice(2);
  const passthroughStart = ownArgs.indexOf("--");
  jsonMode = (passthroughStart === -1 ? ownArgs : ownArgs.slice(0, passthroughStart)).includes("--json");
  const beforePassthrough = passthroughStart === -1 ? ownArgs : ownArgs.slice(0, passthroughStart);
  if (beforePassthrough.some((arg) => arg === "-v" || arg === "--version")) {
    process.stdout.write(jsonMode ? `${JSON.stringify({ ok: true, version })}\n` : `${version}\n`);
    return;
  }
  if (ownArgs[0] === "doctor") {
    runDoctor(ownArgs.slice(1));
    return;
  }
  if (ownArgs[0] === "setup") {
    await runSetup(ownArgs.slice(1));
    return;
  }
  if (ownArgs[0] === "update") {
    runUpdate(ownArgs.slice(1));
    return;
  }
  if (ownArgs[0] === "models") {
    runModels(ownArgs.slice(1));
    return;
  }
  const args = parseArgs(argv);

  if (args.json && (args.interactive || !args.url)) {
    die("--json needs a URL or file and can't be combined with the guided flow");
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
  if (download.info) {
    reportInfo(download);
    return;
  }

  const outputDir = path.resolve(download.output);
  if (fs.existsSync(outputDir) && !fs.statSync(outputDir).isDirectory()) {
    die(`--output is a file, not a directory: ${outputDir}`);
  }

  const interactiveTerminal = Boolean(process.stdout.isTTY);
  const local = !isUrl(download.url);
  const source = local ? path.resolve(download.url) : null;
  if (local && !fs.existsSync(source)) {
    die(`not a URL or an existing file: ${download.url}`);
  }
  if (local && download.captionsOnly) {
    die("--captions-only needs a link; use --transcript for local files");
  }
  if (download.captionsOnly && (download.frames || download.sheet)) {
    die("--captions-only skips the media, so it can't be combined with --frames or --sheet");
  }
  if ((download.crop || download.zoom) && (!download.video || download.captionsOnly)) {
    die("--crop and --zoom change the picture, so add --frames FPS, --sheet or --video");
  }
  if (download.maxRes && (local || !download.video || download.captionsOnly)) {
    die("--max-res limits a video download, so use it with a link and --video, --frames or --sheet");
  }
  if (!local && !hasYtDlp()) {
    die("yt-dlp not found on PATH", 1, "Install it with brew install yt-dlp.");
  }

  try {
    fs.mkdirSync(outputDir, { recursive: true });
  } catch (error) {
    die(`couldn't create the output directory ${outputDir} (${error.code})`);
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "grabit-"));
  // die() exits the process, which skips finally blocks.
  process.once("exit", () => fs.rmSync(work, { recursive: true, force: true }));
  try {
    const fetched = local
      ? useLocalFile(download, outputDir, source)
      : fetchFromUrl(download, outputDir, work, { quiet: download.json, progress: interactiveTerminal });

    if (!local && cropsClip(download)) {
      fetched.files = fetched.files.map((entry) => {
        const file = cropClip(entry.file, stemOf(entry.file), null, download, sourceOf(entry));
        return { ...entry, file, duration: measureDuration(file), ...dimensions(file), codecs: codecs(file), bytes: fs.statSync(file).size };
      });
    }

    if (fetched.files.length > 1 && (download.transcript || download.frames || download.sheet)) {
      throw new GrabitError("--transcript, --frames and --sheet work on one item at a time", "Drop --playlist or pass one link.");
    }

    const result = {
      ok: true,
      kind: download.captionsOnly ? "captions" : download.video || (local && hasVideo(fetched.files[0].file)) ? "video" : "audio",
      files: fetched.files,
    };
    if (download.transcript || download.captionsOnly) {
      result.transcript = writeTranscript(download, fetched);
    }
    if (download.frames || download.sheet) {
      const media = fetched.files[0].file;
      const whole = download.frames ? null : measureDuration(media);
      const duration = whole && fetched.window ? Math.min(fetched.window.end ?? whole, whole) - fetched.window.start : whole;
      const dir = freeName(fetched.stem, " frames", fetched.origin);
      if (!download.frames && !duration) {
        throw new GrabitError("couldn't tell how long this media is", "Pass --frames FPS along with --sheet.");
      }
      result.frames = extractFrames(media, dir, {
        window: fetched.window,
        fps: download.frames ?? overviewFps(duration),
        offset: download.section?.start ?? 0,
        crop: download.crop,
        zoom: download.zoom,
      });
      remember(dir, fetched.origin);
    }
    if (download.sheet) {
      result.sheets = makeSheets(result.frames.dir, result.frames.dir.slice(0, -" frames".length));
    }

    const looksAtPicture = download.frames || download.sheet || download.transcript;
    if (local && looksAtPicture) {
      const from = clipStart(source);
      const origin = from === 0 ? null : from !== null
        ? `grabit cut this clip starting at ${clockTime(from)} of the original, but times here count from the clip's own start.`
        : CLIP_NAME.test(path.basename(source, path.extname(source))) && "This file looks like a clip, so times here count from its own start.";
      if (origin) {
        result.note = `${origin} For the original's times, pass the original link or file with --section.`;
      }
    }

    const warnings = [
      !local && download.video && !download.captionsOnly && !hasFfmpeg()
        && "ffmpeg not found, so yt-dlp couldn't merge the best video with its audio and the duration and size are unknown. Install it (brew install ffmpeg) and download again.",
      result.transcript?.cues === 0 && "the transcript is empty: nothing is said in this part.",
      languageDoubt({ ...fetched, noSpeech: fetched.noSpeech ?? fetched.heard?.noSpeech }),
    ].filter(Boolean);
    if (warnings.length) {
      result.warning = warnings.join(" ");
    }

    if (download.json) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }
    printReport(result);
  } catch (error) {
    if (error instanceof GrabitError) {
      die(error.message, 1, error.hint);
    }
    throw error;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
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
