const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const { name, version } = require("../package.json");
const { GrabitError } = require("./errors");

const ROOT = path.join(__dirname, "..");
const INSTALL_COMMAND = `npm install -g ${name}@latest`;
const YT_DLP_REMINDER = "If downloads are failing, yt-dlp is usually the outdated one: brew upgrade yt-dlp, your package manager's upgrade, or yt-dlp -U for the official download";

function npm(args) {
  const res = spawnSync("npm", args, { encoding: "utf8", shell: process.platform === "win32" });
  if (res.error) {
    throw new GrabitError("npm not found on PATH", `Update grabit with the package manager you installed it with. ${YT_DLP_REMINDER}`);
  }
  return res;
}

function isNewer(candidate, current) {
  const [a, b] = [candidate, current].map((value) => value.split(".").map(Number));
  const index = a.findIndex((part, i) => part !== b[i]);
  return index !== -1 && a[index] > b[index];
}

// Running npm over a checkout or another package manager's install would leave a second or replaced copy.
function manualCommand() {
  if (fs.existsSync(path.join(ROOT, ".git"))) {
    return `git -C "${ROOT}" pull`;
  }
  const globalRoot = npm(["root", "-g"]).stdout.trim();
  const installed = path.join(globalRoot, name);
  const ownedByNpm = globalRoot && fs.existsSync(installed) && fs.realpathSync(installed) === fs.realpathSync(ROOT);
  return ownedByNpm ? null : INSTALL_COMMAND;
}

function update() {
  const view = npm(["view", name, "version", "--prefer-online"]);
  const latest = view.stdout.trim();
  if (view.status !== 0 || !/^\d+\.\d+\.\d+$/.test(latest)) {
    throw new GrabitError("couldn't ask npm for the latest version", "Check the connection and try again.");
  }

  const result = { from: version, latest, updated: false, reminder: YT_DLP_REMINDER };
  if (!isNewer(latest, version)) {
    return result;
  }
  const command = manualCommand();
  if (command) {
    return { ...result, command };
  }
  const install = npm(["install", "-g", `${name}@latest`]);
  if (install.status !== 0) {
    // npm announces a version some minutes before its package can be downloaded.
    if (/\b(E404|ETARGET)\b/.test(install.stderr) && install.stderr.includes(name)) {
      throw new GrabitError(`grabit ${latest} was just released and npm doesn't have its package ready yet`, `Try grabit update again in a few minutes; ${version} keeps working.`);
    }
    const reason = /EACCES|EPERM/.test(install.stderr) ? "npm wasn't allowed to write to its global folder" : "npm couldn't install the new version";
    throw new GrabitError(reason, `Run it yourself to see why: ${INSTALL_COMMAND}`);
  }
  return { ...result, updated: true };
}

module.exports = { update };
