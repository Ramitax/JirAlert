"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { carryOverData, DATA_FILES } = require("../src/migrate.js");

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "jiralert-migrate-"));
}

test("carryOverData: trae los archivos que faltan en el destino", async () => {
  const from = await tempDir();
  const to = await tempDir();

  await fs.writeFile(path.join(from, "config.json"), '{"targetUrl":"x"}', "utf8");
  await fs.writeFile(path.join(from, "state.json"), '{"targets":{}}', "utf8");

  const copied = await carryOverData(from, to, DATA_FILES);

  assert.deepEqual(copied, ["config.json", "state.json"]);
  assert.equal(await fs.readFile(path.join(to, "config.json"), "utf8"), '{"targetUrl":"x"}');
});

test("carryOverData: nunca pisa un archivo que ya existe en el destino", async () => {
  const from = await tempDir();
  const to = await tempDir();

  await fs.writeFile(path.join(from, "config.json"), "viejo", "utf8");
  await fs.writeFile(path.join(to, "config.json"), "nuevo", "utf8");

  const copied = await carryOverData(from, to, DATA_FILES);

  assert.deepEqual(copied, []);
  assert.equal(await fs.readFile(path.join(to, "config.json"), "utf8"), "nuevo");
});

test("carryOverData: ignora los archivos que no están en el origen", async () => {
  const from = await tempDir();
  const to = await tempDir();

  await fs.writeFile(path.join(from, "config.json"), "{}", "utf8");

  const copied = await carryOverData(from, to, DATA_FILES);

  assert.deepEqual(copied, ["config.json"]);
  assert.equal(fsSync.existsSync(path.join(to, "state.json")), false);
});

test("carryOverData: sin carpeta de origen no hace nada y no explota", async () => {
  const to = await tempDir();
  const missing = path.join(to, "no-existe");

  assert.deepEqual(await carryOverData(missing, to, DATA_FILES), []);
});

test("DATA_FILES: incluye la configuración, el estado y los respaldos de la versión anterior", () => {
  assert.ok(DATA_FILES.includes("config.json"));
  assert.ok(DATA_FILES.includes("state.json"));
  assert.ok(DATA_FILES.includes("config.v1.bak"));
  assert.ok(DATA_FILES.includes("state.v1.bak"));
});
