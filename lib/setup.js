const { spawnSync } = require("child_process");

const { TOOLS, doctor } = require("./doctor");
const { installModel, listModels } = require("./models");
const { downloadYtDlp, onPath, packageManager, recipe } = require("./platform");

const DEFAULT_MODEL = "large-v3-turbo";

function plan(model, manager) {
  const missing = doctor().checks.filter((check) => !check.found && check.name !== "whisper model");
  const steps = new Map();
  for (const check of missing) {
    const tool = TOOLS.find((entry) => entry.name === check.name);
    // A fresh install already brings what an upgrade would.
    const upgrade = tool.upgrade && !missing.some((entry) => entry.name === "whisper-cli");
    const how = recipe(tool.package, manager, { upgrade });
    const step = steps.get(how.text) ?? { name: tool.package, command: how.text, for: [], required: false, how };
    step.for.push(check.for);
    step.required ||= check.required;
    steps.set(how.text, step);
  }
  const wanted = [...steps.values()].map((step) => ({ ...step, for: step.for.join("; "), manual: !step.how.command && !step.how.download }));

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

async function install({ model, how }, { quiet, showProgress, announce }) {
  if (model) {
    installModel(model, { showProgress, announce });
    return { status: "installed" };
  }
  if (how.download) {
    const note = await downloadYtDlp({ announce });
    return { status: "installed", ...(note ? { note } : {}) };
  }
  const [bin, ...args] = how.command;
  if (bin === "sudo" && !onPath("sudo")) {
    return { status: "manual", note: "run it as root" };
  }
  // With --json, stdout belongs to the result, so the installer talks on stderr.
  const res = spawnSync(bin, args, { stdio: quiet ? ["ignore", 2, 2] : "inherit" });
  return { status: res.status === 0 ? "installed" : "failed" };
}

async function setup({ yes, all, model, confirm, ...output }) {
  const manager = packageManager();
  const steps = [];
  for (const step of plan(model, manager)) {
    const { how: _how, model: stepModel, manual, ...described } = step;
    let result = { status: "manual" };
    if (!manual) {
      const chosen = yes ? step.required || all || Boolean(model && stepModel) : confirm ? await confirm(step) : false;
      result = { status: yes || confirm ? "skipped" : "planned" };
      if (chosen) {
        try {
          result = await install(step, output);
        } catch (failure) {
          result = { status: "failed", error: failure.message };
        }
      }
    }
    steps.push({ ...described, ...result });
  }
  return { ready: doctor().ready, manager: manager?.name ?? null, steps };
}

module.exports = { setup };
