"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  defaultConfig,
  migrateConfig,
  addTarget,
  renameTarget,
  removeTarget,
  activateTarget,
  withInterval,
  MAX_NAME_LENGTH,
} = require("../src/targets.js");

const ATOS = "https://mc-mutual.atlassian.net/browse/ATOS-1142";
const OTHER = "https://mc-mutual.atlassian.net/browse/ATOS-449";

test("defaultConfig: arranca con ATOS-1142 cada 5 minutos", () => {
  const config = defaultConfig();

  assert.equal(config.intervalMinutes, 5);
  assert.equal(config.targets.length, 1);
  assert.equal(config.targets[0].issueKey, "ATOS-1142");
  assert.equal(config.targets[0].name, "ATOS-1142");
  assert.equal(config.targets[0].url, ATOS);
  assert.equal(config.targets[0].enabled, true);
  assert.equal(config.activeTargetId, config.targets[0].id);
});

test("migrateConfig: convierte la forma v1 de una sola URL", () => {
  const config = migrateConfig({ targetUrl: ATOS, intervalMinutes: 30 });

  assert.equal(config.intervalMinutes, 30);
  assert.equal(config.targets.length, 1);
  assert.equal(config.targets[0].issueKey, "ATOS-1142");
  assert.equal(config.targets[0].name, "ATOS-1142");
  assert.equal(config.activeTargetId, config.targets[0].id);
});

test("migrateConfig: es idempotente sobre la forma nueva", () => {
  const once = migrateConfig({ targetUrl: ATOS, intervalMinutes: 30 });
  const twice = migrateConfig(once);

  assert.deepEqual(twice, once);
});

test("migrateConfig: basura y URLs inválidas caen en los valores por defecto", () => {
  assert.deepEqual(migrateConfig(null), defaultConfig());
  assert.deepEqual(migrateConfig("cualquier cosa"), defaultConfig());
  assert.deepEqual(migrateConfig({ targetUrl: "https://x.atlassian.net/boards/1" }), defaultConfig());
  assert.deepEqual(migrateConfig({ targets: [] }), defaultConfig());
});

test("migrateConfig: arregla una activeTargetId que apunta a ninguna parte", () => {
  const config = migrateConfig({
    intervalMinutes: 10,
    activeTargetId: "fantasma",
    targets: [{ id: "t1", name: "Mía", url: ATOS, issueKey: "ATOS-1142", enabled: true }],
  });

  assert.equal(config.activeTargetId, "t1");
  assert.equal(config.targets[0].name, "Mía");
});

test("addTarget: suma una vigilancia con la clave como nombre por defecto", () => {
  const config = addTarget(defaultConfig(), { url: OTHER });

  assert.equal(config.targets.length, 2);
  assert.equal(config.targets[1].issueKey, "ATOS-449");
  assert.equal(config.targets[1].name, "ATOS-449");
  assert.notEqual(config.targets[0].id, config.targets[1].id);
});

test("addTarget: respeta el nombre pedido y rechaza una URL repetida", () => {
  const config = addTarget(defaultConfig(), { url: OTHER, name: "  Fibra óptica  " });
  assert.equal(config.targets[1].name, "Fibra óptica");

  assert.throws(() => addTarget(config, { url: ATOS }), /ya está/);
  assert.throws(() => addTarget(config, { url: "no es una url" }), /browse/);
});

test("renameTarget: recorta espacios y rechaza un nombre vacío", () => {
  const config = defaultConfig();
  const id = config.targets[0].id;

  assert.equal(renameTarget(config, id, "   Pago Directo  ").targets[0].name, "Pago Directo");
  assert.throws(() => renameTarget(config, id, "   "), /nombre/i);
  assert.throws(() => renameTarget(config, "no-existe", "x"), /vigilancia/i);
});

test("renameTarget: no deja crecer el nombre sin límite", () => {
  const config = defaultConfig();
  const longName = "a".repeat(MAX_NAME_LENGTH + 40);

  assert.equal(renameTarget(config, config.targets[0].id, longName).targets[0].name.length, MAX_NAME_LENGTH);
});

test("removeTarget: si se borra la activa, la activa pasa a otra", () => {
  const config = addTarget(defaultConfig(), { url: OTHER });
  const [first, second] = config.targets;
  const activated = activateTarget(config, second.id);

  const removed = removeTarget(activated, second.id);

  assert.equal(removed.targets.length, 1);
  assert.equal(removed.targets[0].id, first.id);
  assert.equal(removed.activeTargetId, first.id);
});

test("removeTarget: borrar la última deja la lista vacía y sin activa", () => {
  const removed = removeTarget(defaultConfig(), defaultConfig().targets[0].id);

  assert.deepEqual(removed.targets, []);
  assert.equal(removed.activeTargetId, null);
});

test("withInterval: acepta un número en rango y rechaza el resto", () => {
  assert.equal(withInterval(defaultConfig(), "10").intervalMinutes, 10);
  assert.throws(() => withInterval(defaultConfig(), 0), /intervalo/i);
  assert.throws(() => withInterval(defaultConfig(), 121), /intervalo/i);
  assert.throws(() => withInterval(defaultConfig(), "cada rato"), /intervalo/i);
});
