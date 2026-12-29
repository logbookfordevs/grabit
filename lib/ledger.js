const fs = require("fs");
const os = require("os");
const path = require("path");

// Remembers which source each saved file came from, so a file with the same name
// from somewhere else is neither handed back as this one nor overwritten.
const FILE = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "grabit", "saved.json");

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    return {};
  }
}

function stamp(file) {
  const { size, mtimeMs } = fs.statSync(file);
  return `${size}:${Math.round(mtimeMs)}`;
}

function remember(file, source) {
  const saved = Object.fromEntries(Object.entries(load()).filter(([name]) => fs.existsSync(name)));
  saved[file] = { source, stamp: stamp(file) };
  const draft = `${FILE}.${process.pid}`;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(draft, JSON.stringify(saved));
    fs.renameSync(draft, FILE);
  } catch {
    fs.rmSync(draft, { force: true });
  }
}

// The source of a file grabit saved and nobody changed since, else null.
function untouchedSource(file, saves = load()) {
  const saved = saves[file];
  return saved && saved.stamp === stamp(file) ? saved.source : null;
}

function untouchedSources(dir) {
  const saves = load();
  const files = fs.readdirSync(dir).map((name) => path.join(dir, name));
  return new Map(files.map((file) => [file, untouchedSource(file, saves)]));
}

// Free, or our own untouched result for this source; otherwise the next numbered name.
function freeName(stem, ending, source) {
  for (let number = 1; ; number += 1) {
    const candidate = `${stem}${number > 1 ? ` (${number})` : ""}${ending}`;
    if (!fs.existsSync(candidate) || untouchedSource(candidate) === source) {
      return candidate;
    }
  }
}

module.exports = { freeName, remember, untouchedSources };
