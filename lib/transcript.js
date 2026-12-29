const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { GrabitError } = require("./errors");
const { measureDuration, toSpeechWav } = require("./media");

const MODEL_DIR = path.join(os.homedir(), ".local", "share", "whisper", "models");
const VAD_MODEL = path.join(__dirname, "..", "assets", "vad", "ggml-silero-v5.1.2.bin");
const CUE_LETTERS = "42";
const REPEAT_GAP = 0.5;
const PAUSE_SECONDS = 2;
const SPEECH_PADDING = 0.3;
const LANGUAGE_SECONDS = 30;
const MODEL_PREFERENCE = ["large-v3-turbo", "large-v3", "medium", "small", "base", "tiny"];
const MODEL_HINT =
  "Run `grabit models install large-v3-turbo` (about 1.6 GB; base is about 150 MB), " +
  "or point GRABIT_WHISPER_MODEL at a whisper.cpp model you have.";

function toSeconds(stamp) {
  const [h, m, rest] = stamp.split(":");
  return Number(h) * 3600 + Number(m) * 60 + Number(rest.replace(",", "."));
}

function toStamp(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

function parseSrt(text) {
  return text
    .replace(/\r/g, "")
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.trim().split("\n");
      const timing = lines.findIndex((line) => line.includes("-->"));
      if (timing === -1) {
        return null;
      }
      const [start, end] = lines[timing].split("-->").map((part) => toSeconds(part.trim().split(" ")[0]));
      return { start, end, text: lines.slice(timing + 1).join("\n").trim() };
    })
    .filter((cue) => cue && cue.text);
}

function formatSrt(cues) {
  return cues.map((cue, index) => `${index + 1}\n${toStamp(cue.start)} --> ${toStamp(cue.end)}\n${cue.text}\n`).join("\n");
}

function collapseRepeats(cues) {
  return cues.reduce((kept, cue) => {
    const previous = kept.at(-1);
    if (previous && previous.text === cue.text && cue.start - previous.end < REPEAT_GAP) {
      previous.end = Math.max(previous.end, cue.end);
    } else {
      kept.push({ ...cue });
    }
    return kept;
  }, []);
}

function cuesInWindow(cues, window) {
  if (!window) {
    return cues;
  }
  const last = window.end ?? Infinity;
  return cues
    .filter((cue) => cue.end > window.start && cue.start < last)
    .map((cue) => ({ ...cue, start: Math.max(cue.start, window.start), end: Math.min(cue.end, last) }));
}

function pickCaptions(info, lang = null) {
  const manual = info.subtitles || {};
  const auto = info.automatic_captions || {};
  const wanted = lang || info.language || Object.keys(auto).find((key) => key.endsWith("-orig"))?.replace(/-orig$/, "");
  if (!wanted) {
    return null;
  }

  const sameLanguage = (key) => key === wanted || key.split("-")[0] === wanted.split("-")[0];
  const manualKey = Object.keys(manual).find((key) => key === wanted) ?? Object.keys(manual).find(sameLanguage);
  if (manualKey) {
    return { lang: manualKey, source: "captions" };
  }
  const autoKey = [`${wanted}-orig`, wanted].find((key) => auto[key]);
  return autoKey ? { lang: autoKey, source: "auto-captions" } : null;
}

function captionLanguages(info) {
  const manual = Object.keys(info.subtitles || {}).filter((key) => key !== "live_chat");
  const original = Object.keys(info.automatic_captions || {}).filter((key) => key.endsWith("-orig"));
  return [...new Set([...manual, ...original.map((key) => key.replace(/-orig$/, ""))])];
}

// Where somebody speaks, in seconds, or null when this can't be told.
function findSpeech(wav) {
  const res = spawnSync("whisper-vad-speech-segments", ["-f", wav, "-vm", VAD_MODEL, "-np"], { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 });
  if (res.error || res.status !== 0) {
    return null;
  }
  return [...res.stdout.matchAll(/start = ([\d.]+), end = ([\d.]+)/g)].map(([, start, end]) => ({ start: start / 100, end: end / 100 }));
}

// Whisper stretches cues over long pauses, so each stretch of speech is heard on its own.
function speechBlocks(speech, duration) {
  const blocks = [];
  for (const { start, end } of speech) {
    const previous = blocks.at(-1);
    if (previous && start - previous.end < PAUSE_SECONDS) {
      previous.end = Math.max(previous.end, end);
    } else {
      blocks.push({ start, end });
    }
  }
  return blocks.map(({ start, end }) => ({ start: Math.max(0, start - SPEECH_PADDING), end: Math.min(duration, end + SPEECH_PADDING) }));
}

function detectSpokenLanguage(wav, blocks, model, work) {
  const longest = [...blocks].sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  const start = longest.start + Math.max(0, (longest.end - longest.start - LANGUAGE_SECONDS) / 2);
  const sample = path.join(work, "sample.wav");
  toSpeechWav(wav, sample, { start, maxSeconds: Math.min(LANGUAGE_SECONDS, longest.end - start) });
  const res = spawnSync("whisper-cli", ["-m", model, "-f", sample, "-l", "auto", "-dl"], { encoding: "utf8" });
  const match = /auto-detected language: (\w+)(?: \(p = ([\d.]+)\))?/.exec(`${res.stdout}${res.stderr}`);
  return match ? { language: match[1], confidence: Number(match[2] ?? 1) } : null;
}

function withSpeech(media, window, run) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "grabit-whisper-"));
  try {
    const wav = path.join(work, "speech.wav");
    toSpeechWav(media, wav, window ? { start: window.start, maxSeconds: window.end === null ? null : window.end - window.start } : {});
    const duration = measureDuration(wav) ?? 0;
    const speech = findSpeech(wav);
    const blocks = speech?.length ? speechBlocks(speech, duration) : [{ start: 0, end: duration }];
    return run({ work, wav, blocks, noSpeech: speech?.length === 0 });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

function detectLanguage(media) {
  let model;
  try {
    model = findWhisperModel();
  } catch {
    return null;
  }
  return withSpeech(media, null, ({ work, wav, blocks, noSpeech }) => {
    const heard = detectSpokenLanguage(wav, blocks, model, work);
    return heard && { ...heard, noSpeech };
  });
}

function findWhisperModel(env = process.env) {
  if (env.GRABIT_WHISPER_MODEL) {
    if (!fs.existsSync(env.GRABIT_WHISPER_MODEL)) {
      throw new GrabitError(`GRABIT_WHISPER_MODEL points to a missing file: ${env.GRABIT_WHISPER_MODEL}`, MODEL_HINT);
    }
    return env.GRABIT_WHISPER_MODEL;
  }

  const models = fs.existsSync(MODEL_DIR) ? fs.readdirSync(MODEL_DIR).filter((name) => /^ggml-.+\.bin$/.test(name)) : [];
  const rank = (name) => {
    const index = MODEL_PREFERENCE.findIndex((size) => name.startsWith(`ggml-${size}`));
    return index === -1 ? MODEL_PREFERENCE.length : index;
  };
  const best = models.sort((a, b) => rank(a) - rank(b))[0];
  if (!best) {
    throw new GrabitError("no whisper model found for --transcript", MODEL_HINT);
  }
  return path.join(MODEL_DIR, best);
}

function transcribeWithWhisper(media, { lang, offset, window = null }) {
  const model = findWhisperModel();
  return withSpeech(media, window, ({ work, wav, blocks, noSpeech }) => {
    const heard = lang ? null : detectSpokenLanguage(wav, blocks, model, work);
    const language = lang ?? heard?.language ?? "auto";
    const parts = blocks.map(({ start, end }, index) => {
      const stem = path.join(work, `part-${index}`);
      toSpeechWav(wav, `${stem}.wav`, { start, maxSeconds: end - start });
      return { start, end, stem };
    });

    // One call for all parts, so the model loads once.
    const files = parts.flatMap(({ stem }) => ["-f", `${stem}.wav`, "-of", stem]);
    const res = spawnSync("whisper-cli", ["-m", model, "-l", language, "-osrt", "-np", "-ml", CUE_LETTERS, "-sow", ...files], { encoding: "utf8", maxBuffer: 64 * 1024 ** 2 });
    if (res.error) {
      throw new GrabitError("whisper-cli not found on PATH", "Install it with brew install whisper-cpp.");
    }
    if (res.status !== 0) {
      throw new GrabitError(`whisper-cli failed: ${(res.stderr || "").trim().split("\n").at(-1)}`);
    }
    const cues = parts.flatMap(({ start, end, stem }) =>
      parseSrt(fs.readFileSync(`${stem}.srt`, "utf8"))
        .map((cue) => ({ ...cue, start: cue.start + start, end: Math.min(cue.end + start, end) }))
        .filter((cue) => cue.end > cue.start)
        .map((cue) => ({ ...cue, start: cue.start + offset, end: cue.end + offset }))
    );
    return { cues, language, heard, noSpeech, model: path.basename(model, ".bin").replace(/^ggml-/, "") };
  });
}

module.exports = {
  MODEL_DIR,
  captionLanguages,
  collapseRepeats,
  cuesInWindow,
  detectLanguage,
  findWhisperModel,
  formatSrt,
  parseSrt,
  pickCaptions,
  transcribeWithWhisper,
};
