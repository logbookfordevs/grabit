const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { GrabitError } = require("./errors");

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

function probe(file, entries) {
  const res = spawnSync("ffprobe", ["-v", "error", ...entries, "-of", "csv=p=0", file], { encoding: "utf8" });
  return res.status === 0 ? res.stdout.trim() : null;
}

function measureDuration(file) {
  const seconds = Number.parseFloat(probe(file, ["-show_entries", "format=duration"]));
  return Number.isFinite(seconds) ? Math.round(seconds * 100) / 100 : null;
}

function hasVideo(file) {
  return Boolean(probe(file, ["-select_streams", "v", "-show_entries", "stream=codec_type"]));
}

function seekArgs(window) {
  if (!window) {
    return [];
  }
  return ["-ss", String(window.start), ...(window.end === null ? [] : ["-to", String(window.end)])];
}

function cutClip(source, target, window, { video }) {
  const codec = video
    ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-c:a", "aac", "-movflags", "+faststart"]
    : ["-vn", "-c:a", "libmp3lame", "-q:a", "0"];
  ffmpeg([...seekArgs(window), "-i", source, ...codec, target]);
}

function toSpeechWav(source, target, { maxSeconds = null } = {}) {
  const limit = maxSeconds === null ? [] : ["-t", String(maxSeconds)];
  ffmpeg(["-i", source, ...limit, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", target]);
}

function frameName(seconds) {
  return `t${seconds.toFixed(3).padStart(10, "0")}.jpg`;
}

function extractFrames(source, dir, { fps, offset }) {
  if (!hasVideo(source)) {
    throw new GrabitError("--frames needs a video, but this media has no video stream");
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    if (/^(t\d+\.\d+|raw-\d+)\.jpg$/.test(name)) {
      fs.rmSync(path.join(dir, name));
    }
  }

  const firstFramePerSlot = `select='isnan(prev_selected_t)+gt(floor(t*${fps}),floor(prev_selected_t*${fps}))',showinfo`;
  const res = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "info", "-y", "-i", source, "-vf", firstFramePerSlot, "-fps_mode", "vfr", "-q:v", "3", path.join(dir, "raw-%06d.jpg")],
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
  return { dir, count: times.length, fps, first: times[0] ?? null, last: times.at(-1) ?? null };
}

module.exports = { cutClip, extractFrames, frameName, hasVideo, measureDuration, toSpeechWav };
