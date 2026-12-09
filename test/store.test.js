"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const {
  loadConfig,
  saveConfig,
  loadState,
  saveState,
  defaultState,
  targetState,
} = require("../src/store.js");
const { defaultConfig } = require("../src/targets.js");

const ATOS = "https://mc-mutual.atlassian.net/browse/ATOS-1142";
const OTHER = "https://mc-mutual.atlassian.net/browse/ATOS-449";

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "jira-vigia-"));
}

test("loadConfig: sin archivo arranca con ATOS-1142 cada 5 minutos", async () => {
  const dir = await tempDir();

  assert.deepEqual(await loadConfig(dir), defaultConfig());
});

test("saveConfig + loadConfig: dos vigilancias sobreviven al reinicio", async () => {
  const dir = await tempDir();
  const config = {
    intervalMinutes: 15,
    activeTargetId: "t2",
    targets: [
      { id: "t1", name: "Pago Directo", url: ATOS, issueKey: "ATOS-1142", enabled: true },
      { id: "t2", name: "Otra", url: OTHER, issueKey: "ATOS-449", enabled: true },
    ],
  };

  await saveConfig(dir, config);

  assert.deepEqual(await loadConfig(dir), config);
});

test("loadConfig: migra la forma v1 y deja el respaldo intacto", async () => {
  const dir = await tempDir();
  const legacy = { targetUrl: ATOS, intervalMinutes: 30 };
  const legacyText = JSON.stringify(legacy);
  await fs.writeFile(path.join(dir, "config.json"), legacyText, "utf8");

  const config = await loadConfig(dir);

  assert.equal(config.intervalMinutes, 30);
  assert.equal(config.targets.length, 1);
  assert.equal(config.targets[0].issueKey, "ATOS-1142");

  const backup = await fs.readFile(path.join(dir, "config.v1.bak"), "utf8");
  assert.equal(backup, legacyText);

  // A second load must not touch the backup again.
  await fs.writeFile(path.join(dir, "config.v1.bak"), "respaldo intocable", "utf8");
  await loadConfig(dir);
  assert.equal(await fs.readFile(path.join(dir, "config.v1.bak"), "utf8"), "respaldo intocable");
});

test("loadConfig: un archivo corrupto cae en los valores por defecto", async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, "config.json"), "{ esto no es json", "utf8");

  assert.deepEqual(await loadConfig(dir), defaultConfig());
});

test("loadState: sin archivo no hay estado de ninguna vigilancia", async () => {
  const dir = await tempDir();

  assert.deepEqual(await loadState(dir, defaultConfig()), defaultState());
});

test("saveState + loadState: conserva el estado de cada vigilancia por separado", async () => {
  const dir = await tempDir();
  const state = {
    targets: {
      t1: {
        baselineDone: true,
        knownKeys: ["ATOS-2", "ATOS-1"],
        issues: [{ key: "ATOS-2", summary: "Prueba", status: "Cerrado", type: "Prueba", created: "", url: "u" }],
        fresh: [{ key: "ATOS-2", firstSeenAt: "2026-12-09T12:00:00.000Z" }],
        lastCheckAt: "2026-12-09T12:00:00.000Z",
        lastError: null,
        lastStatus: "ok",
        lastMessage: "Sin novedades.",
      },
      t2: targetState(),
    },
  };

  await saveState(dir, state);

  assert.deepEqual(await loadState(dir, defaultConfig()), state);
});

test("loadState: migra el estado plano v1 a la primera vigilancia", async () => {
  const dir = await tempDir();
  const legacy = {
    baselineDone: true,
    knownKeys: ["ATOS-1142-1"],
    issues: [],
    fresh: [],
    lastCheckAt: "2026-12-09T09:34:54.000Z",
    lastError: null,
  };
  const legacyText = JSON.stringify(legacy);
  await fs.writeFile(path.join(dir, "state.json"), legacyText, "utf8");

  const config = defaultConfig();
  const state = await loadState(dir, config);

  assert.equal(Object.keys(state.targets).length, 1);
  assert.equal(state.targets[config.targets[0].id].baselineDone, true);
  assert.deepEqual(state.targets[config.targets[0].id].knownKeys, ["ATOS-1142-1"]);

  const backup = await fs.readFile(path.join(dir, "state.v1.bak"), "utf8");
  assert.equal(backup, legacyText);
});

test("saveState: no deja restos temporales ni archivos de más", async () => {
  const dir = await tempDir();
  await saveState(dir, defaultState());

  assert.deepEqual(await fs.readdir(dir), ["state.json"]);
});

test("loadState: un archivo corrupto cae en el estado por defecto", async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, "state.json"), "[[[", "utf8");

  assert.deepEqual(await loadState(dir, defaultConfig()), defaultState());
});

test("saveState: descarta estados de vigilancia con basura dentro", async () => {
  const dir = await tempDir();
  await saveState(dir, { targets: { t1: { knownKeys: "no es una lista", issues: null } } });

  const state = await loadState(dir, defaultConfig());
  assert.deepEqual(state.targets.t1.knownKeys, []);
  assert.deepEqual(state.targets.t1.issues, []);
  assert.equal(state.targets.t1.baselineDone, false);
});
