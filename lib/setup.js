const { spawnSync } = require("child_process");

const { doctor } = require("./doctor");
const { installModel, listModels } = require("./models");

const DEFAULT_MODEL = "large-v3-turbo";

function plan(model) {
  const missing = doctor().checks.filter((check) => !check.found && check.name !== "whisper model");
  const steps = [...new Set(missing.map((check) => check.fix))].map((command) => {
    const covered = missing.filter((check) => check.fix === command);
    return {
      name: command.split(" ").at(-1),
      command,
      for: covered.map((check) => check.for).join("; "),
      required: covered.some((check) => check.required),
    };
  });
  // A fresh install already brings what an upgrade would.
  const installs = new Set(steps.filter((step) => step.command.startsWith("brew install")).map((step) => step.name));
  const wanted = steps.filter((step) => !(step.command.startsWith("brew upgrade") && installs.has(step.name)));

  const { models, available } = listModels();
  const name = model ?? DEFAULT_MODEL;
  const present = model ? models.some((entry) => entry.name === model) : models.some((entry) => entry.used);
  if (!present) {
    const size = available.find((entry) => entry.name === name)?.size;
    wanted.push({
      name: `whisper model ${name}`,
      command: `grabit models install ${name}`,
      for: `transcripts without site captions${size ? `, ${size} download` : ""}`,
      required: false,
      model: name,
    });
  }
  return wanted;
}

function hasBrew() {
  return !spawnSync("brew", ["--version"], { stdio: "ignore" }).error;
}

function install(step, { quiet, showProgress, announce }) {
  if (step.model) {
    installModel(step.model, { showProgress, announce });
    return "installed";
  }
  if (!hasBrew()) {
    return "manual";
  }
  const [bin, ...args] = step.command.split(" ");
  // With --json, stdout belongs to the result, so the installer talks on stderr.
  const res = spawnSync(bin, args, { stdio: quiet ? ["ignore", 2, 2] : "inherit" });
  return res.status === 0 ? "installed" : "failed";
}

async function setup({ yes, all, model, confirm, ...output }) {
  const steps = [];
  for (const step of plan(model)) {
    const chosen = yes ? step.required || all || Boolean(model && step.model) : confirm ? await confirm(step) : false;
    let status = yes || confirm ? "skipped" : "planned";
    let error;
    if (chosen) {
      try {
        status = install(step, output);
      } catch (failure) {
        status = "failed";
        error = failure.message;
      }
    }
    const { model: _model, ...described } = step;
    steps.push({ ...described, status, ...(error ? { error } : {}) });
  }
  return { ready: doctor().ready, brew: hasBrew(), steps };
}

module.exports = { setup };
