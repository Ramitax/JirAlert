"use strict";

/**
 * Local persistence: configuration plus the per-watch "already notified" state.
 *
 * v1 kept one flat state next to one targetUrl. v2 keeps a map keyed by target
 * id. Both are read transparently and, when a v1 file is found, the original is
 * copied to `<name>.v1.bak` before anything can overwrite it: a migration bug
 * must never cost the baseline the human already paid for.
 *
 * Nothing is ever written to Jira: "seen" is a purely local notion.
 */

const fs = require("node:fs/promises");
const path = require("node:path");

const { defaultConfig, migrateConfig } = require("./targets.js");

const CONFIG_FILE = "config.json";
const STATE_FILE = "state.json";

function defaultState() {
  return { targets: {} };
}

function targetState() {
  return {
    baselineDone: false,
    knownKeys: [],
    issues: [],
    fresh: [],
    lastCheckAt: null,
    lastError: null,
    lastStatus: "idle",
    lastMessage: "Todavía no revisé nada.",
  };
}

async function readText(file) {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return null;
  }
}

/** Writes through a temporary file so a crash never leaves half-written JSON. */
async function writeJsonAtomic(file, value) {
  const tmp = `${file}.tmp`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fs.rename(tmp, file);
}

/** Copies a legacy file once, and only once: an existing backup is never replaced. */
async function backupLegacy(dir, fileName, rawText) {
  const backup = path.join(dir, fileName.replace(/\.json$/, ".v1.bak"));

  try {
    await fs.access(backup);
    return backup;
  } catch {
    // No backup yet: create it from the exact bytes we are about to migrate.
  }

  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(backup, rawText, "utf8");
  return backup;
}

function normalizeTargetState(raw) {
  const base = targetState();

  if (!raw || typeof raw !== "object") {
    return base;
  }

  return {
    baselineDone: Boolean(raw.baselineDone),
    knownKeys: Array.isArray(raw.knownKeys)
      ? raw.knownKeys.filter((key) => typeof key === "string")
      : base.knownKeys,
    issues: Array.isArray(raw.issues) ? raw.issues : base.issues,
    fresh: Array.isArray(raw.fresh)
      ? raw.fresh.filter((entry) => entry && typeof entry.key === "string")
      : base.fresh,
    lastCheckAt: typeof raw.lastCheckAt === "string" ? raw.lastCheckAt : null,
    lastError: typeof raw.lastError === "string" ? raw.lastError : null,
    lastStatus: typeof raw.lastStatus === "string" ? raw.lastStatus : base.lastStatus,
    lastMessage: typeof raw.lastMessage === "string" ? raw.lastMessage : base.lastMessage,
  };
}

async function loadConfig(dir) {
  const rawText = await readText(path.join(dir, CONFIG_FILE));

  if (rawText === null) {
    return defaultConfig();
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return defaultConfig();
  }

  const isLegacy = !parsed || typeof parsed !== "object" || !Array.isArray(parsed.targets);

  if (isLegacy) {
    await backupLegacy(dir, CONFIG_FILE, rawText);
  }

  return migrateConfig(parsed);
}

async function saveConfig(dir, config) {
  const normalized = migrateConfig(config);
  await writeJsonAtomic(path.join(dir, CONFIG_FILE), normalized);
  return normalized;
}

async function loadState(dir, config) {
  const rawText = await readText(path.join(dir, STATE_FILE));

  if (rawText === null) {
    return defaultState();
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return defaultState();
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return defaultState();
  }

  if (parsed.targets && typeof parsed.targets === "object" && !Array.isArray(parsed.targets)) {
    const targets = {};
    for (const [id, value] of Object.entries(parsed.targets)) {
      targets[id] = normalizeTargetState(value);
    }
    return { targets };
  }

  // v1: one flat state for one URL. Attach it to the first watch so the
  // baseline already computed is not thrown away.
  await backupLegacy(dir, STATE_FILE, rawText);

  const firstTarget = config?.targets?.[0];
  if (!firstTarget) {
    return defaultState();
  }

  return { targets: { [firstTarget.id]: normalizeTargetState(parsed) } };
}

async function saveState(dir, state) {
  const targets = {};

  for (const [id, value] of Object.entries(state?.targets ?? {})) {
    targets[id] = normalizeTargetState(value);
  }

  await writeJsonAtomic(path.join(dir, STATE_FILE), { targets });
}

module.exports = {
  CONFIG_FILE,
  STATE_FILE,
  defaultState,
  targetState,
  loadConfig,
  saveConfig,
  loadState,
  saveState,
};
