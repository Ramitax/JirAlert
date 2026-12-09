"use strict";

/* Renderer: plain DOM, no framework, no node APIs. Talks to main through window.vigia. */

const byId = (id) => document.getElementById(id);

const els = {
  dot: byId("status-dot"),
  statusText: byId("status-text"),
  winMin: byId("win-min"),
  winMax: byId("win-max"),
  winClose: byId("win-close"),
  settingsToggle: byId("settings-toggle"),
  autostart: byId("autostart"),
  targetList: byId("target-list"),
  addTarget: byId("add-target"),
  addForm: byId("add-form"),
  addUrl: byId("add-url"),
  addName: byId("add-name"),
  addError: byId("add-error"),
  addCancel: byId("add-cancel"),
  name: byId("name"),
  url: byId("url"),
  hint: byId("jql-hint"),
  interval: byId("interval"),
  save: byId("save"),
  check: byId("check"),
  login: byId("login"),
  testNotify: byId("test-notify"),
  remove: byId("remove"),
  error: byId("error"),
  fStatus: byId("f-status"),
  fFrom: byId("f-from"),
  fTo: byId("f-to"),
  fCount: byId("f-count"),
  fClear: byId("f-clear"),
  freshCount: byId("fresh-count"),
  freshClear: byId("fresh-clear"),
  freshList: byId("fresh-list"),
  freshEmpty: byId("fresh-empty"),
  allCount: byId("all-count"),
  allList: byId("all-list"),
  allEmpty: byId("all-empty"),
  footer: byId("footer"),
};

const STATUS_TONE = {
  ok: "ok",
  idle: "idle",
  unauthorized: "bad",
  unauthenticated: "bad",
  forbidden: "bad",
  not_found: "bad",
  config_error: "bad",
  network_error: "bad",
  server_error: "warn",
  rate_limited: "warn",
  http_error: "warn",
};

const INTERVALS = [1, 2, 5, 10, 15, 30, 60];
const COLLAPSE_KEY = "jiraVigia.settingsCollapsed";

let snapshot = null;
let dirty = { name: false, url: false };
let filterStatus = "";

/* ----------------------------------------------------------- static setup --- */

for (const minutes of INTERVALS) {
  const option = document.createElement("option");
  option.value = String(minutes);
  option.textContent = minutes === 60 ? "1 hora" : `${minutes} minuto${minutes === 1 ? "" : "s"}`;
  els.interval.append(option);
}

function readCollapsed() {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(collapsed) {
  try {
    window.localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
  } catch {
    // Persisting the toggle is a convenience; failing to do so is harmless.
  }
}

function applyCollapsed(collapsed) {
  document.body.classList.toggle("collapsed", collapsed);
  els.settingsToggle.setAttribute("aria-expanded", String(!collapsed));
}

applyCollapsed(readCollapsed());

els.settingsToggle.addEventListener("click", () => {
  const collapsed = !document.body.classList.contains("collapsed");
  applyCollapsed(collapsed);
  writeCollapsed(collapsed);
});

els.settingsToggle.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    els.settingsToggle.click();
  }
});

/* ---------------------------------------------------------- window chrome --- */

els.winMin.addEventListener("click", () => void window.vigia.minimize());
els.winMax.addEventListener("click", () => void window.vigia.toggleMaximize());
els.winClose.addEventListener("click", () => void window.vigia.closeWindow());

/* -------------------------------------------------------------- autostart --- */

async function loadAutostart() {
  try {
    const state = await window.vigia.autostartGet();

    if (!state.supported) {
      els.autostart.disabled = true;
      els.autostart.checked = false;
      return;
    }

    els.autostart.checked = Boolean(state.enabled);
  } catch {
    els.autostart.disabled = true;
  }
}

els.autostart.addEventListener("change", async () => {
  const wanted = els.autostart.checked;
  const result = await window.vigia.autostartSet(wanted);

  if (!result.ok) {
    els.autostart.checked = !wanted;
    showError(els.error, result.error ?? "No se pudo cambiar el arranque automático.");
    return;
  }

  els.autostart.checked = Boolean(result.enabled);
  showError(els.error, "");
});

/* ---------------------------------------------------------------- helpers --- */

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function showError(target, message) {
  target.textContent = message ?? "";
  target.hidden = !message;
}

function issueRow(issue, options) {
  const li = document.createElement("li");

  const key = document.createElement("a");
  key.className = "key";
  key.textContent = issue.key;
  key.addEventListener("click", () => void window.vigia.openIssue(issue.key));
  li.append(key);

  const summary = document.createElement("span");
  summary.className = "summary";
  summary.textContent = issue.summary || "(sin resumen)";
  summary.title = issue.summary || "";
  li.append(summary);

  if (issue.status) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.dataset.tone = issue.tone ?? "unknown";
    chip.textContent = issue.status;
    chip.title = issue.status;
    li.append(chip);
  }

  const date = document.createElement("span");
  date.className = "date";
  date.textContent = formatDate(issue.created);
  li.append(date);

  if (options.dismissable) {
    const dismiss = document.createElement("button");
    dismiss.className = "small";
    dismiss.textContent = "Visto";
    dismiss.addEventListener("click", () => void window.vigia.dismiss([issue.key]));
    li.append(dismiss);
  }

  return li;
}

function renderSidebar(snap) {
  els.targetList.replaceChildren();

  for (const target of snap.targets) {
    const li = document.createElement("li");
    if (target.active) li.classList.add("active");
    li.title = `${target.name} · ${target.url}`;

    const dot = document.createElement("span");
    dot.className = "dot small";
    dot.dataset.state = STATUS_TONE[target.lastStatus] ?? "idle";
    li.append(dot);

    const name = document.createElement("span");
    name.className = "side-name";
    name.textContent = target.name;
    li.append(name);

    if (target.freshCount > 0) {
      const badge = document.createElement("span");
      badge.className = "badge hot";
      badge.textContent = String(target.freshCount);
      li.append(badge);
    }

    const key = document.createElement("span");
    key.className = "side-key";
    key.textContent = target.issueKey;
    li.append(key);

    li.addEventListener("click", () => void window.vigia.activateTarget({ id: target.id }));
    els.targetList.append(li);
  }
}

function renderStatusFilter(statuses) {
  const previous = filterStatus;
  els.fStatus.replaceChildren();

  const all = document.createElement("option");
  all.value = "";
  all.textContent = "Todos";
  els.fStatus.append(all);

  for (const status of statuses) {
    const option = document.createElement("option");
    option.value = status;
    option.textContent = status;
    els.fStatus.append(option);
  }

  els.fStatus.value = statuses.includes(previous) ? previous : "";
  filterStatus = els.fStatus.value;
}

function renderFresh(activeState) {
  const byKey = new Map((activeState.issues ?? []).map((issue) => [issue.key, issue]));
  const entries = activeState.fresh ?? [];

  els.freshList.replaceChildren();

  for (const entry of entries) {
    const issue = byKey.get(entry.key) ?? { key: entry.key, summary: "", status: "", created: entry.firstSeenAt };
    els.freshList.append(issueRow(issue, { dismissable: true }));
  }

  els.freshCount.textContent = String(entries.length);
  els.freshCount.classList.toggle("hot", entries.length > 0);
  els.freshClear.hidden = entries.length === 0;
  els.freshEmpty.hidden = entries.length > 0;
}

function renderAll(activeState) {
  const visible = activeState.visible ?? [];
  const total = (activeState.issues ?? []).length;

  els.allList.replaceChildren();
  for (const issue of visible) {
    els.allList.append(issueRow(issue, { dismissable: false }));
  }

  els.allCount.textContent = String(visible.length);
  els.fCount.textContent = visible.length === total ? `${total} en total` : `${visible.length} de ${total}`;
  els.allEmpty.hidden = visible.length > 0;
}

function render(snap) {
  snapshot = snap;

  const active = snap.activeTarget;
  const activeState = snap.activeState ?? {
    issues: [],
    visible: [],
    fresh: [],
    statuses: [],
    lastMessage: "Sin vigilancia seleccionada.",
    lastStatus: "idle",
  };

  els.dot.dataset.state = STATUS_TONE[activeState.lastStatus] ?? "idle";
  els.statusText.textContent = activeState.lastMessage ?? "";

  renderSidebar(snap);

  if (!dirty.name) els.name.value = active?.name ?? "";
  if (!dirty.url) els.url.value = active?.url ?? "";

  els.hint.textContent = active
    ? `Se vigilan las incidencias hijas de ${active.issueKey}. Solo lectura.`
    : "Agregá una vigilancia con el botón + de la izquierda.";

  els.interval.value = String(snap.intervalMinutes);

  renderStatusFilter(activeState.statuses ?? []);
  if (document.activeElement !== els.fFrom) els.fFrom.value = snap.filters.from ?? "";
  if (document.activeElement !== els.fTo) els.fTo.value = snap.filters.to ?? "";

  renderFresh(activeState);
  renderAll(activeState);

  const parts = [];
  if (activeState.baselineDone) parts.push(`${(activeState.knownKeys ?? []).length} claves seguidas`);
  else parts.push("Sin línea base todavía");
  if (!snap.notificationsSupported) parts.push("notificaciones no soportadas por el sistema");
  els.footer.textContent = `${parts.join(" · ")}. Cerrar la ventana no detiene la vigilancia: sigue en la bandeja.`;
}

async function run(action, button) {
  showError(els.error, "");
  if (button) button.disabled = true;
  try {
    const result = await action();
    if (result && result.ok === false) showError(els.error, result.error);
    return result;
  } finally {
    if (button) button.disabled = false;
  }
}

/* ----------------------------------------------------------------- events --- */

els.name.addEventListener("input", () => {
  dirty.name = true;
});

els.url.addEventListener("input", () => {
  dirty.url = true;
});

els.save.addEventListener("click", async () => {
  const active = snapshot?.activeTarget;
  if (!active) return;

  await run(async () => {
    if (dirty.url) {
      const updated = await window.vigia.updateTarget({ id: active.id, url: els.url.value });
      if (!updated.ok) return updated;
      dirty.url = false;
    }

    if (dirty.name) {
      const renamed = await window.vigia.renameTarget({ id: active.id, name: els.name.value });
      if (!renamed.ok) return renamed;
      dirty.name = false;
    }

    return window.vigia.setInterval(Number(els.interval.value));
  }, els.save);
});

els.interval.addEventListener("change", () => {
  void run(() => window.vigia.setInterval(Number(els.interval.value)), null);
});

els.check.addEventListener("click", () => {
  void run(async () => render(await window.vigia.checkNow()), els.check);
});

els.login.addEventListener("click", () => {
  void window.vigia.login();
});

els.testNotify.addEventListener("click", async () => {
  const result = await window.vigia.testNotification();
  if (!result.ok) showError(els.error, "El sistema no admite notificaciones nativas.");
});

els.remove.addEventListener("click", async () => {
  const active = snapshot?.activeTarget;
  if (!active) return;
  await run(() => window.vigia.removeTarget({ id: active.id }), els.remove);
});

els.fStatus.addEventListener("change", () => {
  filterStatus = els.fStatus.value;
  void window.vigia.setFilters({ status: filterStatus, from: els.fFrom.value, to: els.fTo.value }).then(render);
});

els.fFrom.addEventListener("change", () => {
  void window.vigia.setFilters({ status: filterStatus, from: els.fFrom.value, to: els.fTo.value }).then(render);
});

els.fTo.addEventListener("change", () => {
  void window.vigia.setFilters({ status: filterStatus, from: els.fFrom.value, to: els.fTo.value }).then(render);
});

els.fClear.addEventListener("click", () => {
  filterStatus = "";
  void window.vigia.setFilters({ status: "", from: "", to: "" }).then(render);
});

els.freshClear.addEventListener("click", () => {
  const keys = (snapshot?.activeState?.fresh ?? []).map((entry) => entry.key);

  if (keys.length === 0) {
    return;
  }

  void window.vigia.dismiss(keys).then(render);
});

els.addTarget.addEventListener("click", () => {
  els.addForm.hidden = !els.addForm.hidden;
  showError(els.addError, "");
  if (!els.addForm.hidden) els.addUrl.focus();
});

els.addCancel.addEventListener("click", () => {
  els.addForm.hidden = true;
  els.addUrl.value = "";
  els.addName.value = "";
  showError(els.addError, "");
});

els.addForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  showError(els.addError, "");

  const result = await window.vigia.addTarget({ url: els.addUrl.value, name: els.addName.value });

  if (!result.ok) {
    showError(els.addError, result.error);
    return;
  }

  els.addUrl.value = "";
  els.addName.value = "";
  els.addForm.hidden = true;
});

/* ------------------------------------------------------------------- boot --- */

window.vigia.onUpdate(render);

void loadAutostart();

window.vigia
  .getSnapshot()
  .then(render)
  .catch((error) => showError(els.error, String(error)));
