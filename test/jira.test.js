"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseTargetUrl,
  extractIssues,
  buildSearchPath,
  classifyStatus,
  diffNewIssues,
  normalizeIssue,
  InvalidTargetUrlError,
  ISSUE_FIELDS,
} = require("../src/jira.js");

test("parseTargetUrl: la URL por defecto vigila las hijas de ATOS-1142", () => {
  const target = parseTargetUrl("https://mc-mutual.atlassian.net/browse/ATOS-1142");

  assert.equal(target.base, "https://mc-mutual.atlassian.net");
  assert.equal(target.issueKey, "ATOS-1142");
  assert.equal(target.jql, "parent = ATOS-1142 ORDER BY created DESC");
  assert.equal(target.browseUrl, "https://mc-mutual.atlassian.net/browse/ATOS-1142");
});

test("parseTargetUrl: ignora espacios, barra final, query y hash", () => {
  const target = parseTargetUrl("  https://mc-mutual.atlassian.net/browse/ATOS-1142/?filtered=1#top  ");

  assert.equal(target.issueKey, "ATOS-1142");
  assert.equal(target.base, "https://mc-mutual.atlassian.net");
});

test("parseTargetUrl: normaliza la clave a mayúsculas", () => {
  assert.equal(parseTargetUrl("https://mc-mutual.atlassian.net/browse/atos-1142").issueKey, "ATOS-1142");
});

test("parseTargetUrl: acepta una instancia con prefijo de contexto", () => {
  assert.equal(parseTargetUrl("https://jira.example.com/jira/browse/ABC-7").issueKey, "ABC-7");
});

test("parseTargetUrl: rechaza una URL que no apunta a una incidencia", () => {
  assert.throws(
    () => parseTargetUrl("https://mc-mutual.atlassian.net/jira/software/projects/ATOS/boards/1"),
    (error) => {
      assert.ok(error instanceof InvalidTargetUrlError);
      assert.match(error.message, /browse/);
      return true;
    },
  );
});

test("parseTargetUrl: rechaza vacío, basura y protocolos que no son http", () => {
  assert.throws(() => parseTargetUrl(""), InvalidTargetUrlError);
  assert.throws(() => parseTargetUrl("   "), InvalidTargetUrlError);
  assert.throws(() => parseTargetUrl("no es una url"), InvalidTargetUrlError);
  assert.throws(() => parseTargetUrl("file:///C:/x/browse/ATOS-1142"), InvalidTargetUrlError);
});

test("buildSearchPath: pide los campos y el límite, codificando los espacios como %20", () => {
  const path = buildSearchPath("parent = ATOS-1142 ORDER BY created DESC");

  assert.ok(path.startsWith("/rest/api/3/search/jql?"));

  const query = new URLSearchParams(path.split("?")[1]);
  assert.equal(query.get("jql"), "parent = ATOS-1142 ORDER BY created DESC");
  assert.equal(query.get("maxResults"), "100");
  assert.equal(query.get("fields"), ISSUE_FIELDS.join(","));
  assert.ok(!path.includes("+"), "los espacios van como %20, no como +");
});

test("classifyStatus: separa sesión vencida del resto de los errores", () => {
  assert.equal(classifyStatus(200), "ok");
  assert.equal(classifyStatus(401), "unauthorized");
  assert.equal(classifyStatus(403), "forbidden");
  assert.equal(classifyStatus(404), "not_found");
  assert.equal(classifyStatus(429), "rate_limited");
  assert.equal(classifyStatus(500), "server_error");
  assert.equal(classifyStatus(418), "http_error");
});

test("diffNewIssues: solo las claves desconocidas, en el orden de entrada", () => {
  const issues = [{ key: "ATOS-3" }, { key: "ATOS-2" }, { key: "ATOS-1" }];

  assert.deepEqual(diffNewIssues(["ATOS-2"], issues).map((issue) => issue.key), ["ATOS-3", "ATOS-1"]);
  assert.deepEqual(diffNewIssues([], issues).map((issue) => issue.key), ["ATOS-3", "ATOS-2", "ATOS-1"]);
  assert.deepEqual(diffNewIssues(["ATOS-1", "ATOS-2", "ATOS-3"], issues), []);
});

test("normalizeIssue: tolera campos faltantes y arma el enlace al ticket", () => {
  const sparse = normalizeIssue({ key: "ATOS-9", fields: { summary: "Prueba UAT" } }, "https://x.atlassian.net");

  assert.deepEqual(sparse, {
    key: "ATOS-9",
    summary: "Prueba UAT",
    status: "",
    type: "",
    created: "",
    url: "https://x.atlassian.net/browse/ATOS-9",
  });

  const empty = normalizeIssue({ key: "ATOS-8", fields: null }, "https://x.atlassian.net");
  assert.equal(empty.summary, "");
  assert.equal(empty.url, "https://x.atlassian.net/browse/ATOS-8");
});

test("normalizeIssue: lee estado, tipo y fecha cuando vienen", () => {  const full = normalizeIssue(
    {
      key: "ATOS-7",
      fields: {
        summary: "KO REQ-9",
        status: { name: "Cerrado" },
        issuetype: { name: "Prueba" },
        created: "2026-11-04T10:17:00.000+0100",
      },
    },
    "https://x.atlassian.net",
  );

  assert.equal(full.status, "Cerrado");
  assert.equal(full.type, "Prueba");
  assert.equal(full.created, "2026-11-04T10:17:00.000+0100");
});

test("extractIssues: devuelve la lista cuando la respuesta tiene la forma esperada", () => {
  assert.deepEqual(extractIssues({ issues: [] }), []);
  assert.deepEqual(extractIssues({ issues: [{ key: "ATOS-1" }] }).map((issue) => issue.key), ["ATOS-1"]);
});

test("extractIssues: una respuesta sin lista NO se toma como cero incidencias", () => {
  assert.equal(extractIssues({ errorMessages: ["No autorizado"] }), null);
  assert.equal(extractIssues(null), null);
  assert.equal(extractIssues({}), null);
  assert.equal(extractIssues({ issues: "no es una lista" }), null);
  assert.equal(extractIssues("<html>login</html>"), null);
});
