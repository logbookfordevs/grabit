const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { GrabitError } = require("./errors");

// Homebrew goes first, on Linux too: its builds are current and complete.
// A missing package means this manager doesn't ship a usable one.
const MANAGERS = [
  { name: "brew", bin: "brew", install: ["brew", "install"], root: false, packages: { "yt-dlp": "yt-dlp", ffmpeg: "ffmpeg", "whisper-cpp": "whisper-cpp" } },
  // Debian and Ubuntu freeze yt-dlp for years, and sites stop working with an old one.
  { name: "apt", bin: "apt-get", install: ["apt-get", "install", "-y"], root: true, packages: { ffmpeg: "ffmpeg" } },
  { name: "dnf", bin: "dnf", install: ["dnf", "install", "-y"], root: true, packages: { "yt-dlp": "yt-dlp", ffmpeg: "ffmpeg-free" } },
  { name: "pacman", bin: "pacman", install: ["pacman", "-S", "--needed", "--noconfirm"], root: true, packages: { "yt-dlp": "yt-dlp", ffmpeg: "ffmpeg" } },
  { name: "zypper", bin: "zypper", install: ["zypper", "--non-interactive", "install"], root: true, packages: { "yt-dlp": "yt-dlp", ffmpeg: "ffmpeg" } },
  { name: "apk", bin: "apk", install: ["apk", "add"], root: true, packages: { "yt-dlp": "yt-dlp", ffmpeg: "ffmpeg", "whisper-cpp": "whisper.cpp" } },
];

const RELEASES = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const LOCAL_BIN = path.join(os.homedir(), ".local", "bin");

function onPath(bin) {
  return !spawnSync(bin, ["--version"], { stdio: "ignore" }).error;
}

function packageManager() {
  return MANAGERS.find(({ bin }) => onPath(bin)) ?? null;
}

function ytDlpAsset() {
  const suffix = { x64: "", arm64: "_aarch64" }[process.arch];
  const musl = !process.report.getReport().header.glibcVersionRuntime;
  return suffix === undefined ? null : `yt-dlp_${musl ? "musllinux" : "linux"}${suffix}`;
}

// How to get a tool here: a command to run, a download grabit does itself, or words for the user.
function recipe(tool, manager, { upgrade = false } = {}) {
  if (upgrade && manager?.name === "brew") {
    return { text: `brew upgrade ${tool}`, command: ["brew", "upgrade", tool] };
  }
  const name = manager?.packages[tool];
  if (name) {
    const sudo = manager.root && process.getuid?.() !== 0 ? ["sudo"] : [];
    const command = [...sudo, ...manager.install, name];
    return { text: command.join(" "), command };
  }
  if (!manager && process.platform === "darwin") {
    return { text: `brew install ${tool}` };
  }
  if (tool === "yt-dlp" && process.platform !== "win32" && manager?.name !== "brew" && ytDlpAsset()) {
    return { text: "grabit setup (puts the official yt-dlp in ~/.local/bin)", download: true };
  }
  if (tool === "whisper-cpp") {
    return { text: "build whisper.cpp, or use Homebrew: https://github.com/ggml-org/whisper.cpp" };
  }
  return { text: `install ${tool} with your package manager` };
}

async function fetchOk(url) {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) {
    throw new GrabitError("couldn't download yt-dlp from GitHub", "Check the connection and try again.");
  }
  return res;
}

async function downloadYtDlp({ announce = () => {} } = {}) {
  const asset = ytDlpAsset();
  const target = path.join(LOCAL_BIN, "yt-dlp");
  announce(`Downloading the official ${asset} to ${target}`);
  const sums = await (await fetchOk(`${RELEASES}/SHA2-256SUMS`)).text();
  const expected = sums.split("\n").map((line) => line.split(/\s+/)).find(([, name]) => name === asset)?.[0];
  const body = Buffer.from(await (await fetchOk(`${RELEASES}/${asset}`)).arrayBuffer());
  if (!expected || require("crypto").createHash("sha256").update(body).digest("hex") !== expected) {
    throw new GrabitError("the downloaded yt-dlp doesn't match its published checksum, so it was discarded", "Run grabit setup again.");
  }
  fs.mkdirSync(LOCAL_BIN, { recursive: true });
  fs.writeFileSync(`${target}.part`, body, { mode: 0o755 });
  fs.renameSync(`${target}.part`, target);
  const listed = (process.env.PATH ?? "").split(path.delimiter).includes(LOCAL_BIN);
  return listed ? null : `add ${LOCAL_BIN} to your PATH, then open a new terminal`;
}

module.exports = { downloadYtDlp, onPath, packageManager, recipe };
