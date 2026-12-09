"use strict";

/**
 * Presentation and filtering logic for the issue list.
 *
 * Pure functions only: the renderer and the main process share them, which keeps
 * the colour of a status and the meaning of a date range in one single place.
 */

// Most specific rules first: "cancelada" must not be read as "cerrada".
const TONE_RULES = [
  {
    tone: "closed",
    words: ["cancelad", "canceled", "cancelled", "rechazad", "desestimad", "anulad"],
  },
  {
    tone: "done",
    words: ["cerrad", "closed", "completad", "resolve", "resuelt", "resolved", "finalizad", "done"],
  },
  {
    tone: "progress",
    words: ["en curso", "en progreso", "in progress", "en ejecuci", "in review", "en review"],
  },
  {
    tone: "waiting",
    words: [
      "pdte",
      "pendiente",
      "pending",
      "requiere",
      "a completar",
      "espera",
      "bloquead",
      "blocked",
      "validaci",
      "revision",
      "por validar",
    ],
  },
  {
    tone: "open",
    words: ["abiert", "open", "nuevo", "nueva", "to do", "por hacer"],
  },
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Lower case, no accents, single spaces: "Pdte Validación" -> "pdte validacion". */
function normalizeLabel(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Maps a Jira status name to a colour tone. Unknown statuses get "unknown" so
 * the UI never claims a state it does not understand.
 */
function statusTone(name) {
  const label = normalizeLabel(name);

  if (!label) {
    return "unknown";
  }

  for (const rule of TONE_RULES) {
    if (rule.words.some((word) => label.includes(word))) {
      return rule.tone;
    }
  }

  return "unknown";
}

/** Distinct statuses actually present, sorted for the filter dropdown. */
function statusOptions(issues) {
  const seen = new Set();

  for (const issue of issues ?? []) {
    const status = String(issue?.status ?? "").trim();
    if (status) {
      seen.add(status);
    }
  }

  return [...seen].sort((a, b) => a.localeCompare(b, "es"));
}

function dateKey(value) {
  const head = String(value ?? "").slice(0, 10);
  return DATE_PATTERN.test(head) ? head : "";
}

/**
 * Filters by status and by creation date range, both extremes inclusive.
 * Invalid inputs are ignored rather than emptying the list: a half-typed date
 * must not look like "nothing to show".
 */
function applyFilters(issues, filters = {}) {
  const list = Array.isArray(issues) ? issues : [];

  const statusInput = String(filters?.status ?? "").trim();
  const wantsStatus = statusInput.length > 0 && statusInput.toLowerCase() !== "todos";
  const statusNeedle = statusInput.toLowerCase();

  const from = DATE_PATTERN.test(String(filters?.from ?? "")) ? String(filters.from) : "";
  const to = DATE_PATTERN.test(String(filters?.to ?? "")) ? String(filters.to) : "";

  return list.filter((issue) => {
    if (wantsStatus && String(issue?.status ?? "").trim().toLowerCase() !== statusNeedle) {
      return false;
    }

    if (!from && !to) {
      return true;
    }

    const key = dateKey(issue?.created);

    if (!key) {
      return false;
    }

    if (from && key < from) {
      return false;
    }

    if (to && key > to) {
      return false;
    }

    return true;
  });
}

module.exports = { statusTone, statusOptions, applyFilters, normalizeLabel, dateKey };
