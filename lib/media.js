const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { GrabitError } = require("./errors");
const { cellTime, drawText } = require("./labels");

const FFMPEG_HINT = "Install ffmpeg (brew install ffmpeg).";

function ffmpeg(args) {
  const res = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" });
  if (res.error) {
    throw new GrabitError("ffmpeg not found on PATH", FFMPEG_HINT);
  }
  if (res.status !== 0) {
    throw new GrabitError(`ffmpeg failed: ${(res.stderr || "").trim().split("\n").at(-1)}`);
  }
}

// ffmpeg empties its target before it can fail, so the target only appears once it is complete.
function writeWhole(target, args) {
  const draft = path.join(path.dirname(target), `.grabit-${process.pid}${path.extname(target)}`);
  try {
    ffmpeg([...args, draft]);
    fs.renameSync(draft, target);
  } finally {
    fs.rmSync(draft, { force: true });
  }
}

function probe(file, entries) {
  const res = spawnSync("ffprobe", ["-v", "error", ...entries, "-of", "csv=p=0", file], { encoding: "utf8", maxBuffer: 256 * 1024 ** 2 });
  return res.status === 0 ? res.stdout.trim() : null;
}

// Browser recorders (MediaRecorder) write WebM without a duration in the header.
function packetSpan(file) {
  const packets = (probe(file, ["-show_entries", "packet=pts_time,duration_time"]) || "")
    .split("\n")
    .map((line) => line.split(",").map(Number.parseFloat))
    .filter(([start]) => Number.isFinite(start));
  if (packets.length < 2) {
    return null;
  }
  let first = Infinity;
  let last = -Infinity;
  for (const [start, length] of packets) {
    first = Math.min(first, start);
    last = Math.max(last, start + (length || 0));
  }
  return last - first;
}

function measureDuration(file) {
  const header = Number.parseFloat(probe(file, ["-show_entries", "format=duration"]));
  const seconds = Number.isFinite(header) ? header : packetSpan(file);
  return seconds === null ? null : Math.round(seconds * 100) / 100;
}

function hasFfprobe() {
  return !spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).error;
}

// Cover art counts as a video stream for ffmpeg, but there is nothing to watch in it.
function hasVideo(file) {
  return dimensions(file) !== null;
}

function playsAnywhere(file) {
  const res = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=format_name:stream=codec_type,codec_name,pix_fmt", "-of", "json", file], { encoding: "utf8" });
  const { streams = [], format } = JSON.parse(res.stdout || "{}");
  return Boolean(format?.format_name?.includes("mp4")) && streams.every(({ codec_type: type, codec_name: codec, pix_fmt: pixels }) =>
    type === "video" ? ["h264", "mjpeg", "png"].includes(codec) && (codec !== "h264" || /^yuvj?420p$/.test(pixels)) : type !== "audio" || codec === "aac"
  );
}

function codecs(file) {
  return (probe(file, ["-show_entries", "stream=codec_name"]) || "").split("\n").map((name) => name.replace(/,+$/, "")).filter(Boolean);
}

function dimensions(file) {
  const res = spawnSync(
    "ffprobe",
    ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_disposition=attached_pic:stream_side_data=rotation", "-of", "json", file],
    { encoding: "utf8" }
  );
  const stream = res.status === 0 ? JSON.parse(res.stdout).streams?.[0] : null;
  if (!stream || stream.disposition?.attached_pic) {
    return null;
  }
  const rotation = stream.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0;
  const [width, height] = Math.abs(rotation) % 180 === 90 ? [stream.height, stream.width] : [stream.width, stream.height];
  return { width, height };
}

const CLIP_TAG = /(?:^| \| )grabit clip from (\d+(?:\.\d+)?)s$/;

function readComment(file) {
  const res = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format_tags", "-of", "json", file], { encoding: "utf8" });
  const tags = res.status === 0 ? JSON.parse(res.stdout).format?.tags ?? {} : {};
  return Object.entries(tags).find(([name]) => name.toLowerCase() === "comment")?.[1] ?? "";
}

function clipTag(source, start) {
  const own = readComment(source).replace(CLIP_TAG, "");
  return ["-metadata", `comment=${own ? `${own} | ` : ""}grabit clip from ${start}s`];
}

// Where grabit cut this file from, kept inside it so renaming doesn't lose it.
function clipStart(file) {
  const match = CLIP_TAG.exec(readComment(file));
  return match ? Number(match[1]) : null;
}

// The clip is already saved, so failing to tag it is not worth failing the run.
function tagClip(file, start) {
  try {
    writeWhole(file, ["-i", file, "-map", "0", "-c", "copy", ...clipTag(file, start), ...(/\.(mp4|m4a|mov)$/i.test(file) ? ["-movflags", "+faststart"] : [])]);
    return true;
  } catch {
    return false;
  }
}

function resolveCrop(crop, size) {
  const pixels = (value, total) => (typeof value === "string" ? Math.round((parseFloat(value) / 100) * total) : value);
  const side = (start, length, total) => {
    const from = pixels(crop[start], total);
    const span = pixels(crop[length], total);
    const rounded = typeof crop[start] === "string" || typeof crop[length] === "string";
    return [from, rounded && from + span === total + 1 ? span - 1 : span];
  };
  const [x, width] = side("x", "width", size.width);
  const [y, height] = side("y", "height", size.height);
  return { x, y, width, height };
}

// ffmpeg silently shifts a crop that runs past the edge, so reject it here.
function pictureFilters(source, { crop = null, zoom = null }) {
  const size = dimensions(source);
  if (!size) {
    throw new GrabitError("--crop and --zoom need a video, but this media has no video stream");
  }
  const area = crop ? resolveCrop(crop, size) : null;
  if (area && (area.x + area.width > size.width || area.y + area.height > size.height)) {
    const { x, y, width, height } = crop;
    throw new GrabitError(`--crop ${x},${y},${width},${height} falls outside the ${size.width}x${size.height} picture`);
  }
  if (area && (area.width < 2 || area.height < 2)) {
    throw new GrabitError(`--crop ${crop.x},${crop.y},${crop.width},${crop.height} is less than 2 pixels wide or tall`);
  }
  return [
    ...(area ? [`crop=${area.width}:${area.height}:${area.x}:${area.y}:exact=1`] : []),
    ...(zoom ? [`scale=iw*${zoom}:ih*${zoom}:flags=lanczos`] : []),
  ];
}

function seekArgs(window) {
  if (!window) {
    return [];
  }
  return ["-ss", String(window.start), ...(window.end === null ? [] : ["-to", String(window.end)])];
}

let h264;

// Fedora's and openSUSE's ffmpeg come without libx264, but with Cisco's OpenH264.
function h264Args() {
  h264 ??= /\blibx264\b/.test(spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" }).stdout ?? "")
    ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"]
    : ["-c:v", "libopenh264", "-b:v", "10M"];
  return h264;
}

function cutClip(source, target, window, { video, filters = [] }) {
  const evenSides = ["scale=trunc(iw/2)*2:trunc(ih/2)*2", "format=yuv420p"];
  const picture = ["-vf", [...filters, ...evenSides].join(",")];
  const codec = video
    ? [...picture, ...h264Args(), "-c:a", "aac", "-movflags", "+faststart"]
    : ["-vn", "-c:a", "libmp3lame", "-q:a", "0"];
  const tag = window ? clipTag(source, Math.round(((clipStart(source) ?? 0) + window.start) * 1000) / 1000) : [];
  writeWhole(target, [...seekArgs(window), "-i", source, ...codec, ...tag]);
}

function toSpeechWav(source, target, { start = 0, maxSeconds = null } = {}) {
  const seek = start ? ["-ss", String(start)] : [];
  const limit = maxSeconds === null ? [] : ["-t", String(maxSeconds)];
  ffmpeg([...seek, "-i", source, ...limit, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", target]);
}

function frameName(seconds) {
  return `t${seconds.toFixed(3).padStart(10, "0")}.jpg`;
}

// No fixed threshold fits both a film cut and a small label changing, so the biggest jumps win.
function biggestChanges(source, window, filters) {
  const small = filters.length ? [] : ["scale='min(640,iw)':-2:flags=fast_bilinear"];
  const watch = [...filters, ...small, "select='gte(scene,0)'", "metadata=print:key=lavfi.scene_score:file=-"].join(",");
  const res = spawnSync("ffmpeg", ["-v", "error", ...seekArgs(window), "-i", source, "-map", "0:v:0", "-vf", watch, "-f", "null", "-"], { encoding: "utf8", maxBuffer: 512 * 1024 ** 2 });
  if (res.error || res.status !== 0) {
    throw new GrabitError(`ffmpeg couldn't look for changes: ${(res.stderr || "").trim().split("\n").at(-1)}`, FFMPEG_HINT);
  }
  const jumps = [...res.stdout.matchAll(/frame:(\d+)\s.*?pts_time:([\d.]+)\s+lavfi\.scene_score=([\d.]+)/g)]
    .map(([, frame, time, score]) => ({ frame: Number(frame), time: Number(time), score: Number(score) }))
    .filter(({ frame, score }) => frame > 0 && score > 0)
    .sort((a, b) => b.score - a.score);
  return jumps
    .filter(({ score }) => score >= jumps[0].score * SMALLEST_CHANGE)
    .reduce((kept, jump) => (kept.some(({ time }) => Math.abs(time - jump.time) < CHANGE_GAP) ? kept : [...kept, jump]), [])
    .slice(0, MOST_CHANGES)
    .map(({ frame }) => frame);
}

function extractFrames(source, dir, { fps, offset, window = null, crop = null, zoom = null }) {
  if (!hasVideo(source)) {
    throw new GrabitError("--frames needs a video, but this media has no video stream");
  }
  const filters = crop || zoom ? pictureFilters(source, { crop, zoom }) : [];
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    if (/^(t\d+\.\d+|raw-\d+)\.jpg$/.test(name)) {
      fs.rmSync(path.join(dir, name));
    }
  }

  // Timestamps are rounded, so a frame a hair before its slot still belongs to it.
  const slot = (time) => `floor(${time}*${fps}+${SLOT_SLACK})`;
  const wanted = fps === "changes"
    ? [0, ...biggestChanges(source, window, filters)].map((frame) => `eq(n,${frame})`).join("+")
    : `isnan(prev_selected_t)+gt(${slot("t")},${slot("prev_selected_t")})`;
  const select = `select='${wanted}'`;
  const firstFramePerSlot = [select, ...filters, "showinfo"].join(",");
  const res = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "info", "-y", ...seekArgs(window), "-i", source, "-map", "0:v:0", "-vf", firstFramePerSlot, "-fps_mode", "vfr", "-q:v", "3", path.join(dir.replaceAll("%", "%%"), "raw-%06d.jpg")],
    { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 }
  );
  if (res.error) {
    throw new GrabitError("ffmpeg not found on PATH", FFMPEG_HINT);
  }
  if (res.status !== 0) {
    throw new GrabitError(`ffmpeg failed: ${(res.stderr || "").trim().split("\n").at(-1)}`);
  }

  const frameTimes = [...res.stderr.matchAll(/Parsed_showinfo.*?pts_time:\s*([\d.]+)/g)].map((match) => Number(match[1]));
  const raw = fs.readdirSync(dir).filter((name) => name.startsWith("raw-")).sort();
  if (raw.length !== frameTimes.length) {
    throw new GrabitError(`ffmpeg wrote ${raw.length} frames but reported ${frameTimes.length} timestamps`);
  }
  const times = raw.map((name, index) => {
    const time = Math.round((offset + frameTimes[index]) * 1000) / 1000;
    fs.renameSync(path.join(dir, name), path.join(dir, frameName(time)));
    return time;
  });
  return { dir, count: times.length, fps, first: times[0] ?? null, last: times.at(-1) ?? null, ...(fps === "changes" ? { times } : {}) };
}

const SLOT_SLACK = 0.05;
const MOST_CHANGES = 12;
const SMALLEST_CHANGE = 0.05;
const CHANGE_GAP = 0.2;
const SHEET_CELLS = 36;
const SHEET_SIDE = 2048;
const SHEET_GAP = 4;

function makeSheets(framesDir, stem) {
  const prefix = `${path.basename(stem)} sheet`;
  for (const name of fs.readdirSync(path.dirname(stem))) {
    if (name.startsWith(prefix) && /^( \d+)?\.jpg$/.test(name.slice(prefix.length))) {
      fs.rmSync(path.join(path.dirname(stem), name));
    }
  }

  const frames = fs.readdirSync(framesDir).filter((name) => /^t\d+\.\d+\.jpg$/.test(name)).sort();
  if (frames.length === 0) {
    return [];
  }
  const { width, height } = dimensions(path.join(framesDir, frames[0]));
  const perSheet = Math.min(frames.length, SHEET_CELLS);
  const columns = Math.min(perSheet, Math.max(1, Math.round(Math.sqrt((perSheet * height) / width))));
  const sheetRows = Math.ceil(perSheet / columns);
  const textScaleFor = (cellWidth) => Math.max(1, Math.min(4, Math.floor(cellWidth / 120)));
  const bandFor = (cellWidth) => textScaleFor(cellWidth) * 7;
  const widest = Math.min(width, SHEET_SIDE / columns);
  const scale = Math.min(1, widest / width, (SHEET_SIDE / sheetRows - bandFor(widest)) / height);
  const cellWidth = Math.max(2, Math.round(width * scale));
  const cellHeight = Math.max(2, Math.round(height * scale));
  const textScale = textScaleFor(cellWidth);
  const band = bandFor(cellWidth);
  const cell = `scale=${cellWidth}:${cellHeight},format=rgb24,pad=${cellWidth}:${cellHeight + band}:0:0:black`;
  const pages = Math.ceil(frames.length / SHEET_CELLS);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "grabit-sheet-"));

  try {
    return Array.from({ length: pages }, (_, page) => {
      const names = frames.slice(page * SHEET_CELLS, (page + 1) * SHEET_CELLS);
      const times = names.map((name) => Number(name.slice(1, -4)));
      const rows = Math.ceil(names.length / columns);
      const sheetWidth = columns * cellWidth + (columns - 1) * SHEET_GAP;
      const sheetHeight = rows * (cellHeight + band) + (rows - 1) * SHEET_GAP;

      const labels = Buffer.alloc(sheetWidth * sheetHeight * 4);
      times.forEach((time, index) => {
        const left = (index % columns) * (cellWidth + SHEET_GAP) + textScale;
        const top = Math.floor(index / columns) * (cellHeight + band + SHEET_GAP) + cellHeight + textScale;
        drawText(labels, sheetWidth, cellTime(time), left, top, textScale);
      });
      const overlay = path.join(work, "labels.rgba");
      fs.writeFileSync(overlay, labels);

      const file = `${stem} sheet${pages > 1 ? ` ${page + 1}` : ""}.jpg`;
      const res = spawnSync(
        "ffmpeg",
        [
          "-hide_banner", "-loglevel", "error", "-y",
          "-f", "image2pipe", "-c:v", "mjpeg", "-i", "-",
          "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${sheetWidth}x${sheetHeight}`, "-i", overlay,
          "-filter_complex", `[0:v]${cell},tile=${columns}x${rows}:padding=${SHEET_GAP}:color=white[grid];[grid][1:v]overlay`,
          "-frames:v", "1", "-q:v", "3", file,
        ],
        { input: Buffer.concat(names.map((name) => fs.readFileSync(path.join(framesDir, name)))) }
      );
      if (res.status !== 0) {
        throw new GrabitError(`ffmpeg couldn't build the contact sheet: ${String(res.stderr || "").trim().split("\n").at(-1)}`);
      }
      return { file, columns, rows, times };
    });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Just under one slot per cell, so an overview never spills onto a second sheet.
function overviewFps(duration) {
  return Math.floor(((SHEET_CELLS - 2 * SLOT_SLACK) / duration) * 1e6) / 1e6;
}

module.exports = { clipStart, codecs, cutClip, dimensions, extractFrames, frameName, hasFfprobe, hasVideo, makeSheets, measureDuration, overviewFps, pictureFilters, playsAnywhere, tagClip, toSpeechWav };
