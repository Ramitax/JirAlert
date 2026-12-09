"use strict";

/**
 * The multi-watch configuration model.
 *
 * v1 stored a single `targetUrl`. v2 stores a list of watches, each one with its
 * own name, URL and enabled flag. `migrateConfig` accepts both shapes, so an
 * existing config.json keeps working without the human touching anything.
 *
 * Everything here is pure: no file system, no Electron, so it is testable with
 * node:test.
 */

const { parseTargetUrl } = require("./jira.js");

const MAX_NAME_LENGTH = 60;
const DEFAULT_INTERVAL_MINUTES = 5;
const MIN_INTERVAL_MINUTES = 1;
const MAX_INTERVAL_MINUTES = 120;
const DEFAULT_TARGET_URL = "https://mc-mutual.atlassian.net/browse/ATOS-1142";

function normalizeName(raw, fallback) {
  const value = String(raw ?? "").replace(/\s+/g, " ").trim();
  const name = value || String(fallback ?? "").replace(/\s+/g, " ").trim();

  if (!name) {
    throw new Error("El nombre de la vigilancia no puede quedar vacío.");
  }

  return name.slice(0, MAX_NAME_LENGTH);
}

function validateInterval(value) {
  const minutes = Number(value);

  if (
    !Number.isInteger(minutes) ||
    minutes < MIN_INTERVAL_MINUTES ||
    minutes > MAX_INTERVAL_MINUTES
  ) {
    throw new Error(
      `El intervalo debe ser un número entero de minutos entre ${MIN_INTERVAL_MINUTES} y ${MAX_INTERVAL_MINUTES}.`,
    );
  }

  return minutes;
}

/** "t1", "t2"... derived from the highest numeric suffix in use. */
function nextId(targets) {
  let highest = 0;

  for (const target of targets ?? []) {
    const match = /^t(\d+)$/.exec(String(target?.id ?? ""));
    if (match) {
      highest = Math.max(highest, Number(match[1]));
    }
  }

  return `t${highest + 1}`;
}

function makeTarget(input, targets) {
  const parsed = parseTargetUrl(input?.url);

  if (targets.some((target) => target.url === parsed.browseUrl && target.issueKey === parsed.issueKey)) {
    throw new Error("Esa URL ya está entre las vigilancias.");
  }

  return {
    id: nextId(targets),
    name: normalizeName(input?.name, parsed.issueKey),
    url: parsed.browseUrl,
    issueKey: parsed.issueKey,
    enabled: true,
  };
}

function defaultConfig() {
  const parsed = parseTargetUrl(DEFAULT_TARGET_URL);

  return {
    intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    activeTargetId: "t1",
    targets: [
      {
        id: "t1",
        name: parsed.issueKey,
        url: parsed.browseUrl,
        issueKey: parsed.issueKey,
        enabled: true,
      },
    ],
  };
}

/**
 * Accepts v1 (`{ targetUrl, intervalMinutes }`), v2, or garbage.
 * Never throws: anything unusable degrades to the default config, because a
 * broken config file must not stop the watcher from starting.
 */
function migrateConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return defaultConfig();
  }

  let intervalMinutes = DEFAULT_INTERVAL_MINUTES;
  try {
    intervalMinutes = validateInterval(raw.intervalMinutes);
  } catch {
    intervalMinutes = DEFAULT_INTERVAL_MINUTES;
  }

  const source = Array.isArray(raw.targets)
    ? raw.targets
    : raw.targetUrl
      ? [{ url: raw.targetUrl }]
      : [];

  const targets = [];

  for (const candidate of source) {
    try {
      const parsed = parseTargetUrl(candidate?.url);

      if (targets.some((target) => target.url === parsed.browseUrl)) {
        continue;
      }

      targets.push({
        id: typeof candidate?.id === "string" && candidate.id ? candidate.id : nextId(targets),
        name: normalizeName(candidate?.name, parsed.issueKey),
        url: parsed.browseUrl,
        issueKey: parsed.issueKey,
        enabled: candidate?.enabled !== false,
      });
    } catch {
      // A single broken entry must not discard the rest of the list.
    }
  }

  if (targets.length === 0) {
    return defaultConfig();
  }

  const activeTargetId = targets.some((target) => target.id === raw.activeTargetId)
    ? raw.activeTargetId
    : targets[0].id;

  return { intervalMinutes, activeTargetId, targets };
}

function addTarget(config, input) {
  const target = makeTarget(input, config.targets);

  return {
    ...config,
    targets: [...config.targets, target],
    activeTargetId: target.id,
  };
}

function renameTarget(config, id, name) {
  const index = config.targets.findIndex((target) => target.id === id);

  if (index === -1) {
    throw new Error("No existe esa vigilancia.");
  }

  const targets = [...config.targets];
  targets[index] = { ...targets[index], name: normalizeName(name) };

  return { ...config, targets };
}

function removeTarget(config, id) {
  const targets = config.targets.filter((target) => target.id !== id);
  const activeTargetId = targets.some((target) => target.id === config.activeTargetId)
    ? config.activeTargetId
    : (targets[0]?.id ?? null);

  return { ...config, targets, activeTargetId };
}

function activateTarget(config, id) {
  if (!config.targets.some((target) => target.id === id)) {
    throw new Error("No existe esa vigilancia.");
  }

  return { ...config, activeTargetId: id };
}

function withInterval(config, minutes) {
  return { ...config, intervalMinutes: validateInterval(minutes) };
}

/** Changes the URL of an existing watch, keeping its id and name. */
function updateTargetUrl(config, id, url) {
  const index = config.targets.findIndex((target) => target.id === id);

  if (index === -1) {
    throw new Error("No existe esa vigilancia.");
  }

  const parsed = parseTargetUrl(url);

  if (config.targets.some((target) => target.id !== id && target.url === parsed.browseUrl)) {
    throw new Error("Esa URL ya está entre las vigilancias.");
  }

  const targets = [...config.targets];
  targets[index] = { ...targets[index], url: parsed.browseUrl, issueKey: parsed.issueKey };

  return { ...config, targets };
}

module.exports = {
  MAX_NAME_LENGTH,
  DEFAULT_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
  MAX_INTERVAL_MINUTES,
  DEFAULT_TARGET_URL,
  normalizeName,
  validateInterval,
  nextId,
  defaultConfig,
  migrateConfig,
  addTarget,
  renameTarget,
  removeTarget,
  activateTarget,
  withInterval,
  updateTargetUrl,
};
