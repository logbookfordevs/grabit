const { spawnSync } = require("child_process");

const { listModels } = require("./models");
const { packageManager, recipe } = require("./platform");

const TOOLS = [
  { name: "yt-dlp", args: ["--version"], required: true, package: "yt-dlp", for: "links" },
  { name: "ffmpeg", args: ["-version"], required: true, package: "ffmpeg", for: "MP3, video, cuts, frames and sheets" },
  { name: "ffprobe", args: ["-version"], required: true, package: "ffmpeg", for: "durations and sizes" },
  { name: "whisper-cli", args: ["--help"], required: false, package: "whisper-cpp", for: "transcripts without site captions" },
  { name: "whisper-vad-speech-segments", args: ["--help"], required: false, package: "whisper-cpp", upgrade: true, for: "exact transcript times around pauses" },
];

function hasFfmpeg() {
  return !spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).error;
}

function checkTool({ name, args, required, package: pkg, upgrade, for: use }, manager) {
  const res = spawnSync(name, args, { encoding: "utf8" });
  const found = !res.error && res.status === 0;
  const version = found ? /\d+\.\d+(\.\d+)*/.exec(res.stdout.split("\n")[0])?.[0] ?? null : null;
  return { name, found, version, required, for: use, ...(found ? {} : { fix: recipe(pkg, manager, { upgrade }).text }) };
}

function doctor() {
  const model = listModels().models.find((entry) => entry.used);
  const manager = packageManager();
  const checks = [
    ...TOOLS.map((tool) => checkTool(tool, manager)),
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

module.exports = { TOOLS, doctor, hasFfmpeg };
