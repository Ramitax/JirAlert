"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { statusTone, statusOptions, applyFilters } = require("../src/query.js");

const STATUS_LABELS = [
  "Abierta",
  "Pdte Validación usuario",
  "En curso",
  "Cerrado",
  "Completada",
  "Cancelada",
  "Pdte Revisión",
  "Resuelta",
];

const ISSUES = [
  { key: "ATOS-1", status: "Abierta", created: "2026-11-01T09:00:00.000+0100" },
  { key: "ATOS-2", status: "En curso", created: "2026-11-02T09:00:00.000+0100" },
  { key: "ATOS-3", status: "Pdte Revisión", created: "2026-11-03T09:00:00.000+0100" },
  { key: "ATOS-4", status: "Cerrado", created: "2026-11-04T09:00:00.000+0100" },
  { key: "ATOS-5", status: "Cancelada", created: "2026-11-05T09:00:00.000+0100" },
  { key: "ATOS-6", status: "Completada", created: "2026-11-06T09:00:00.000+0100" },
];

test("statusTone: colorea los estados reales de la instancia", () => {
  assert.equal(statusTone("Abierta"), "open");
  assert.equal(statusTone("En curso"), "progress");
  assert.equal(statusTone("Pdte Revisión"), "waiting");
  assert.equal(statusTone("Pdte Validación usuario"), "waiting");
  assert.equal(statusTone("Cerrado"), "done");
  assert.equal(statusTone("Completada"), "done");
  assert.equal(statusTone("Resuelta"), "done");
  assert.equal(statusTone("Cancelada"), "closed");
});

test("statusTone: ignora mayúsculas y acentos ausentes", () => {
  assert.equal(statusTone("EN CURSO"), "progress");
  assert.equal(statusTone("pdte validacion usuario"), "waiting");
});

test("statusTone: un estado desconocido no inventa color", () => {
  assert.equal(statusTone(""), "unknown");
  assert.equal(statusTone(null), "unknown");
  assert.equal(statusTone("Estado rarísimo"), "unknown");
});

test("statusTone: cubre todos los estados reales sin quedar en unknown", () => {
  for (const label of STATUS_LABELS) {
    assert.notEqual(statusTone(label), "unknown", `${label} quedó sin tono`);
  }
});

test("statusOptions: estados distintos, sin vacíos y ordenados", () => {
  const options = statusOptions([
    { status: "Cerrado" },
    { status: "Abierta" },
    { status: "Cerrado" },
    { status: "" },
    {},
    { status: "En curso" },
  ]);

  assert.deepEqual(options, ["Abierta", "Cerrado", "En curso"]);
});

test("applyFilters: sin filtros devuelve lo mismo en un array nuevo", () => {
  const filtered = applyFilters(ISSUES, {});

  assert.deepEqual(filtered, ISSUES);
  assert.notEqual(filtered, ISSUES);
});

test("applyFilters: filtra por estado, sin importar mayúsculas", () => {
  assert.deepEqual(applyFilters(ISSUES, { status: "cerrado" }).map((i) => i.key), ["ATOS-4"]);
  assert.deepEqual(applyFilters(ISSUES, { status: "Todos" }).map((i) => i.key), ISSUES.map((i) => i.key));
});

test("applyFilters: el rango de fechas incluye los extremos", () => {
  const keys = applyFilters(ISSUES, { from: "2026-11-02", to: "2026-11-04" }).map((i) => i.key);

  assert.deepEqual(keys, ["ATOS-2", "ATOS-3", "ATOS-4"]);
});

test("applyFilters: un solo extremo también acota", () => {
  assert.deepEqual(applyFilters(ISSUES, { from: "2026-11-05" }).map((i) => i.key), ["ATOS-5", "ATOS-6"]);
  assert.deepEqual(applyFilters(ISSUES, { to: "2026-11-02" }).map((i) => i.key), ["ATOS-1", "ATOS-2"]);
});

test("applyFilters: una fecha inválida se ignora en vez de vaciar la lista", () => {
  assert.equal(applyFilters(ISSUES, { from: "no-es-fecha" }).length, ISSUES.length);
});

test("applyFilters: combina estado y fechas", () => {
  const keys = applyFilters(ISSUES, { status: "Cerrado", from: "2026-11-04", to: "2026-11-04" }).map((i) => i.key);

  assert.deepEqual(keys, ["ATOS-4"]);
});

test("applyFilters: una incidencia sin fecha queda fuera solo si hay cota", () => {
  const withEmpty = [...ISSUES, { key: "ATOS-7", status: "Abierta", created: "" }];

  assert.equal(applyFilters(withEmpty, {}).length, withEmpty.length);
  assert.ok(!applyFilters(withEmpty, { from: "2026-11-01" }).some((i) => i.key === "ATOS-7"));
});
