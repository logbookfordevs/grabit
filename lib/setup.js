const { spawnSync } = require("child_process");

const { TOOLS, doctor } = require("./doctor");
const { listModels } = require("./models");
const { downloadYtDlp, onPath, packageManager, recipe } = require("./platform");

// Which model to download is a size-for-quality choice, so setup points to it instead of picking one.
const MODEL_HINT = "For local transcripts, pick a model: grabit models list, then grabit models install <name>.";

function plan(manager) {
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
  return [...steps.values()].map((step) => ({ ...step, for: step.for.join("; "), manual: !step.how.command && !step.how.download }));
}

async function install({ how }, { quiet, announce }) {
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

async function setup({ yes, all, confirm, ...output }) {
  const manager = packageManager();
  const steps = [];
  for (const step of plan(manager)) {
    const { how: _how, manual, ...described } = step;
    let result = { status: "manual" };
    if (!manual) {
      const chosen = yes ? step.required || all : confirm ? await confirm(step) : false;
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
  const hint = listModels().models.some((entry) => entry.used) ? null : MODEL_HINT;
  return { ready: doctor().ready, manager: manager?.name ?? null, steps, ...(hint ? { hint } : {}) };
}

module.exports = { setup };
