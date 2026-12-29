const { spawnSync } = require("child_process");

const { listModels } = require("./models");

const TOOLS = [
  { name: "yt-dlp", args: ["--version"], required: true, fix: "brew install yt-dlp", for: "links" },
  { name: "ffmpeg", args: ["-version"], required: true, fix: "brew install ffmpeg", for: "MP3, video, cuts, frames and sheets" },
  { name: "ffprobe", args: ["-version"], required: true, fix: "brew install ffmpeg", for: "durations and sizes" },
  { name: "whisper-cli", args: ["--help"], required: false, fix: "brew install whisper-cpp", for: "transcripts without site captions" },
  { name: "whisper-vad-speech-segments", args: ["--help"], required: false, fix: "brew upgrade whisper-cpp", for: "exact transcript times around pauses" },
];

function hasFfmpeg() {
  return !spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).error;
}

function checkTool({ name, args, required, fix, for: use }) {
  const res = spawnSync(name, args, { encoding: "utf8" });
  const found = !res.error && res.status === 0;
  const version = found ? /\d+\.\d+(\.\d+)*/.exec(res.stdout.split("\n")[0])?.[0] ?? null : null;
  return { name, found, version, required, for: use, ...(found ? {} : { fix }) };
}

function doctor() {
  const model = listModels().models.find((entry) => entry.used);
  const checks = [
    ...TOOLS.map(checkTool),
    {
      name: "whisper model",
      found: Boolean(model),
      version: model?.name ?? null,
      required: false,
      for: "transcripts without site captions",
      ...(model ? {} : { fix: "grabit models install large-v3-turbo" }),
    },
  ];
  return { ready: checks.every((check) => check.found || !check.required), checks };
}

module.exports = { doctor, hasFfmpeg };
