"use strict";

/**
 * Pure logic for the Jira watcher: target URL parsing, search request building,
 * response classification and issue normalisation.
 *
 * Nothing here touches Electron or the network, so it is testable with node:test.
 * The watcher is strictly read-only against Jira: every request built here is a GET.
 */

const ISSUE_FIELDS = ["summary", "status", "issuetype", "created"];
const MAX_RESULTS = 100;

// Matches ".../browse/KEY-123" and also instances mounted under a context path,
// such as "https://host/jira/browse/KEY-123".
const BROWSE_PATTERN = /\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)\/?$/i;

class InvalidTargetUrlError extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidTargetUrlError";
  }
}

/**
 * Turns a Jira browse URL into everything the watcher needs.
 *
 * @param {string} rawUrl such as https://mc-mutual.atlassian.net/browse/ATOS-1142
 * @returns {{ base: string, issueKey: string, jql: string, browseUrl: string }}
 */
function parseTargetUrl(rawUrl) {
  const value = String(rawUrl ?? "").trim();

  if (!value) {
    throw new InvalidTargetUrlError("La URL está vacía. Ejemplo: https://tu-jira/browse/ATOS-1142");
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new InvalidTargetUrlError("La URL no es válida. Ejemplo: https://tu-jira/browse/ATOS-1142");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new InvalidTargetUrlError("La URL debe empezar por http o https.");
  }

  const match = BROWSE_PATTERN.exec(url.pathname);
  if (!match) {
    throw new InvalidTargetUrlError(
      "La URL debe apuntar a una incidencia, con /browse/CLAVE-123 en el camino.",
    );
  }

  const issueKey = match[1].toUpperCase();

  return {
    base: url.origin,
    issueKey,
    jql: buildChildrenJql(issueKey),
    browseUrl: `${url.origin}/browse/${issueKey}`,
  };
}

/**
 * What "everything that appears inside this issue" means: its children.
 * Verified against the real instance: parent = ATOS-1142 returns the 76
 * "Prueba" sub-tasks registered under that ticket.
 */
function buildChildrenJql(issueKey) {
  return `parent = ${issueKey} ORDER BY created DESC`;
}

/**
 * Builds the search path for /rest/api/3/search/jql.
 * Spaces are sent as %20 rather than "+" to stay friendly to every Jira proxy.
 */
function buildSearchPath(jql, options = {}) {
  const fields = options.fields ?? ISSUE_FIELDS;
  const maxResults = options.maxResults ?? MAX_RESULTS;
  const params = new URLSearchParams({
    jql,
    fields: fields.join(","),
    maxResults: String(maxResults),
  });

  return `/rest/api/3/search/jql?${params.toString().replace(/\+/g, "%20")}`;
}

function classifyStatus(status) {
  if (status === 200) return "ok";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "http_error";
}

/**
 * Issues from `issues` whose key was never seen before, preserving input order
 * (the search returns newest first).
 */
function diffNewIssues(knownKeys, issues) {
  const known = new Set(knownKeys ?? []);
  return (issues ?? []).filter((issue) => !known.has(issue.key));
}

/** Flattens a raw Jira issue into the shape the store and the UI use. */
function normalizeIssue(raw, base) {
  const key = String(raw?.key ?? "");
  const fields = raw?.fields ?? {};
  const text = (value) => (typeof value === "string" ? value : "");

  return {
    key,
    summary: text(fields.summary),
    status: text(fields.status?.name),
    type: text(fields.issuetype?.name),
    created: text(fields.created),
    url: `${base}/browse/${key}`,
  };
}

/**
 * The search endpoint answers with `{ issues: [...] }`. When there is no valid
 * session, Jira Cloud can still answer 200 without that key. Reading that as
 * "zero issues" would pin a baseline at zero and then report every existing
 * child as brand new, so an unexpected shape is never treated as an empty list.
 */
function extractIssues(body) {
  if (!body || typeof body !== "object") {
    return null;
  }

  return Array.isArray(body.issues) ? body.issues : null;
}

module.exports = {
  ISSUE_FIELDS,
  MAX_RESULTS,
  InvalidTargetUrlError,
  parseTargetUrl,
  extractIssues,
  buildChildrenJql,
  buildSearchPath,
  classifyStatus,
  diffNewIssues,
  normalizeIssue,
};
