const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { GrabitError } = require("./errors");
const { MODEL_DIR, findWhisperModel } = require("./transcript");

const BASE_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main";
const RECOMMENDED = [
  { name: "large-v3-turbo", size: "1.6 GB", use: "best transcripts" },
  { name: "small", size: "490 MB", use: "good balance" },
  { name: "base", size: "150 MB", use: "quick and light, mishears more" },
];
const EXAMPLES = RECOMMENDED.map(({ name, size, use }) => `${name} (${size}, ${use})`).join(", ");

function formatSize(bytes) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

function curl(args, options = {}) {
  const res = spawnSync("curl", args, { encoding: "utf8", ...options });
  if (res.error) {
    throw new GrabitError("curl not found on PATH", "Install curl, or download the model by hand into " + MODEL_DIR);
  }
  return res;
}

// Hugging Face states the exact size and SHA-256 on the redirect, before any byte of the model.
function remoteModel(url, name) {
  const res = curl(["-sSI", url]);
  if (/^HTTP\/\S+ 404/m.test(res.stdout)) {
    throw new GrabitError(`there is no whisper.cpp model called ${name}`, `Try ${EXAMPLES}.`);
  }
  const bytes = Number(/^x-linked-size:\s*(\d+)/im.exec(res.stdout)?.[1]);
  const sha256 = /^x-linked-etag:\s*"([0-9a-f]{64})"/im.exec(res.stdout)?.[1];
  if (res.status !== 0 || !bytes || !sha256) {
    throw new GrabitError("couldn't reach Hugging Face to look up the model", "Check the connection and try again.");
  }
  return { bytes, sha256 };
}

function sha256Of(file) {
  const hash = crypto.createHash("sha256");
  const chunk = Buffer.alloc(4 * 1024 ** 2);
  const handle = fs.openSync(file, "r");
  try {
    for (let read = fs.readSync(handle, chunk); read > 0; read = fs.readSync(handle, chunk)) {
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    fs.closeSync(handle);
  }
  return hash.digest("hex");
}

function modelInUse() {
  try {
    return findWhisperModel();
  } catch {
    return null;
  }
}

function describeModel(file) {
  return {
    name: path.basename(file).replace(/^ggml-|\.bin$/g, ""),
    file,
    bytes: fs.statSync(file).size,
    used: file === modelInUse(),
  };
}

function listModels() {
  const names = fs.existsSync(MODEL_DIR) ? fs.readdirSync(MODEL_DIR).filter((name) => /^ggml-.+\.bin$/.test(name)).sort() : [];
  const inUse = modelInUse();
  const files = names.map((name) => path.join(MODEL_DIR, name));
  if (inUse && !files.includes(inUse)) {
    files.push(inUse);
  }
  const available = RECOMMENDED.filter(({ name }) => !names.includes(`ggml-${name}.bin`));
  return { dir: MODEL_DIR, models: files.map(describeModel), available };
}

function installModel(name, { showProgress = false, announce = () => {} } = {}) {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name ?? "")) {
    throw new GrabitError("name the model to install", `For example ${EXAMPLES}.`);
  }
  const file = path.join(MODEL_DIR, `ggml-${name}.bin`);
  if (fs.existsSync(file)) {
    return { ...describeModel(file), downloaded: false };
  }

  const url = `${BASE_URL}/ggml-${name}.bin`;
  const { bytes, sha256 } = remoteModel(url, name);
  const partial = `${file}.part`;
  fs.mkdirSync(MODEL_DIR, { recursive: true });
  const have = fs.existsSync(partial) ? fs.statSync(partial).size : 0;
  if (have > bytes) {
    fs.rmSync(partial);
  }

  if (have !== bytes) {
    announce(`Downloading ${name} (${formatSize(bytes)}) to ${MODEL_DIR}`);
    const res = curl(["-fL", "-C", "-", showProgress ? "--progress-bar" : "-sS", "-o", partial, url], {
      stdio: ["ignore", "ignore", showProgress ? "inherit" : "pipe"],
    });
    if (res.status !== 0) {
      throw new GrabitError(`the download of ${name} stopped before finishing`, "Run the same command again to resume it.");
    }
  }

  if (sha256Of(partial) !== sha256) {
    fs.rmSync(partial);
    throw new GrabitError(`the downloaded ${name} doesn't match its published checksum, so it was discarded`, "Run the same command again.");
  }
  fs.renameSync(partial, file);
  return { ...describeModel(file), downloaded: true };
}

module.exports = { formatSize, installModel, listModels };
