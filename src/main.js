"use strict";

/**
 * Electron main process for JirAlert.
 *
 * Responsibilities:
 *  - own a persistent Chromium partition so the user's manual Jira login survives restarts
 *  - poll every configured watch through /rest/api/3/search/jql (GET only)
 *  - notify on new children, per watch, mentioning its name
 *  - keep the "already seen" set locally, one slice per watch
 *  - expose a small IPC surface to the renderer, with no node integration
 *
 * Read-only by construction: this file builds GET requests only.
 */

const path = require("node:path");

const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  Notification,
  ipcMain,
  shell,
  session,
  nativeImage,
} = require("electron");

const {
  parseTargetUrl,
  extractIssues,
  buildSearchPath,
  classifyStatus,
  diffNewIssues,
  normalizeIssue,
} = require("./jira.js");
const targets = require("./targets.js");
const store = require("./store.js");
const { carryOverData } = require("./migrate.js");
const { statusTone, statusOptions, applyFilters } = require("./query.js");

const PARTITION = "persist:jira-vigia";
const SESSION_PROBE_PATH = "/rest/api/2/myself";
const REQUEST_TIMEOUT_MS = 20000;
const APP_ID = "com.local.jiravigia";
const USER_DATA_FOLDER = "JirAlert";
const APP_LOGO = path.join(__dirname, "..", "assets", "jira.png");
const HIDDEN_ARG = "--hidden";
// Autostart launches the app straight into the tray, without a window in the face.
const startHidden = process.argv.includes(HIDDEN_ARG);

let mainWindow = null;
let loginWindow = null;
let tray = null;
let nextTimer = null;
let config = null;
let state = null;
let dataDir = null;
let checking = false;
let viewFilters = { status: "", from: "", to: "" };

/* ------------------------------------------------------------------ helpers */

function jiraSession() {
  return session.fromPartition(PARTITION);
}

function messageFor(kind, status) {
  switch (kind) {
    case "unauthorized":
      return "La sesión de Jira venció. Iniciá sesión de nuevo para seguir vigilando.";
    case "forbidden":
      return "Esta cuenta no tiene permiso para ver ese ticket.";
    case "not_found":
      return "El ticket de la URL no existe o no se ve desde esta cuenta.";
    case "rate_limited":
      return "Jira pidió esperar: límite de peticiones. Reintento en el próximo ciclo.";
    case "server_error":
      return "Jira devolvió un error de servidor. Reintento en el próximo ciclo.";
    case "network_error":
      return "No se pudo conectar con Jira. Revisá la conexión o la VPN.";
    case "config_error":
      return "La URL de esta vigilancia no es válida.";
    default:
      return `Jira respondió HTTP ${status}.`;
  }
}

function stateFor(id) {
  if (!state.targets[id]) {
    state.targets[id] = store.targetState();
  }
  return state.targets[id];
}

async function persistState() {
  await store.saveState(dataDir, state);
}

async function persistConfig() {
  config = await store.saveConfig(dataDir, config);
}

function withTone(issues) {
  return issues.map((issue) => ({ ...issue, tone: statusTone(issue.status) }));
}

function snapshot() {
  const active = config.targets.find((target) => target.id === config.activeTargetId) ?? null;
  const activeState = active ? stateFor(active.id) : null;

  return {
    intervalMinutes: config.intervalMinutes,
    intervalBounds: { min: targets.MIN_INTERVAL_MINUTES, max: targets.MAX_INTERVAL_MINUTES },
    activeTargetId: active ? active.id : null,
    activeTarget: active ? { id: active.id, name: active.name, url: active.url, issueKey: active.issueKey } : null,
    filters: { ...viewFilters },
    activeState: activeState
      ? {
          ...activeState,
          issues: withTone(activeState.issues),
          visible: withTone(applyFilters(activeState.issues, viewFilters)),
          statuses: statusOptions(activeState.issues),
        }
      : null,
    targets: config.targets.map((target) => {
      const slice = state.targets[target.id] ?? null;
      return {
        id: target.id,
        name: target.name,
        url: target.url,
        issueKey: target.issueKey,
        freshCount: slice?.fresh?.length ?? 0,
        issueCount: slice?.issues?.length ?? 0,
        lastStatus: slice?.lastStatus ?? "idle",
        lastMessage: slice?.lastMessage ?? "Todavía no revisé nada.",
        lastCheckAt: slice?.lastCheckAt ?? null,
        active: target.id === config.activeTargetId,
      };
    }),
    checking,
    notificationsSupported: Notification.isSupported(),
  };
}

function broadcast() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("vigia:update", snapshot());
  }
}

/** GET only. Returns { kind, status, body }. */
async function requestJson(base, requestPath) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await jiraSession().fetch(`${base}${requestPath}`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal: controller.signal,
    });

    const kind = classifyStatus(response.status);
    if (kind !== "ok") {
      return { kind, status: response.status };
    }

    return { kind, status: response.status, body: await response.json() };
  } catch {
    return { kind: "network_error", status: 0 };
  } finally {
    clearTimeout(timeout);
  }
}

function showNotification(title, body, onClick) {
  if (!Notification.isSupported()) {
    return false;
  }

  const notification = new Notification({ title, body, silent: false });
  if (onClick) {
    notification.on("click", onClick);
  }
  notification.show();
  return true;
}

/* --------------------------------------------------------------- monitoring */

function scheduleNext() {
  if (nextTimer) {
    clearTimeout(nextTimer);
    nextTimer = null;
  }

  nextTimer = setTimeout(() => {
    void checkAll();
  }, config.intervalMinutes * 60 * 1000);
}

async function checkAll() {
  if (checking) {
    return;
  }

  checking = true;
  broadcast();

  try {
    const enabled = config.targets.filter((item) => item.enabled);

    if (enabled.length === 0) {
      return;
    }

    // Cost: one extra GET per cycle. Benefit: /search/jql answers 200 with an
    // empty list when there is no session, which is indistinguishable from a
    // ticket with no children. /myself does answer 401, so it is the only
    // reliable gate before trusting an empty result as a baseline.
    const gate = await probeTargetSession(enabled[0]);

    if (!gate.ok) {
      await markTargetsUnavailable(enabled, gate);
      return;
    }

    for (const target of enabled) {
      await checkTarget(target);
    }
  } finally {
    checking = false;
    scheduleNext();
    broadcast();
  }
}

async function probeTargetSession(target) {
  try {
    const parsed = parseTargetUrl(target.url);
    const result = await requestJson(parsed.base, SESSION_PROBE_PATH);
    return { ok: result.kind === "ok", kind: result.kind, status: result.status };
  } catch {
    return { ok: false, kind: "config_error", status: 0 };
  }
}

async function markTargetsUnavailable(list, gate) {
  const now = new Date().toISOString();
  const message = messageFor(gate.kind, gate.status);

  for (const target of list) {
    const slice = stateFor(target.id);
    slice.lastStatus = gate.kind;
    slice.lastMessage = message;
    slice.lastError = message;
    slice.lastCheckAt = now;
  }

  await persistState();
}

async function checkTarget(target) {
  const slice = stateFor(target.id);
  const now = new Date().toISOString();

  let parsed;
  try {
    parsed = parseTargetUrl(target.url);
  } catch (error) {
    slice.lastStatus = "config_error";
    slice.lastMessage = error.message;
    slice.lastError = error.message;
    slice.lastCheckAt = now;
    await persistState();
    return;
  }

  const result = await requestJson(parsed.base, buildSearchPath(parsed.jql));

  if (result.kind !== "ok") {
    const message = messageFor(result.kind, result.status);
    slice.lastStatus = result.kind;
    slice.lastMessage = message;
    slice.lastError = message;
    slice.lastCheckAt = now;
    await persistState();
    return;
  }

  const rawIssues = extractIssues(result.body);

  if (rawIssues === null) {
    slice.lastStatus = "unauthenticated";
    slice.lastMessage = "Jira respondió sin la lista de incidencias: casi seguro la sesión no está iniciada. Usá «Iniciar sesión».";
    slice.lastError = slice.lastMessage;
    slice.lastCheckAt = now;
    await persistState();
    return;
  }

  const issues = rawIssues.map((raw) => normalizeIssue(raw, parsed.base));
  const keys = issues.map((issue) => issue.key);

  slice.lastStatus = "ok";
  slice.lastError = null;
  slice.lastCheckAt = now;

  // First contact with this watch: record what already exists without notifying.
  if (!slice.baselineDone) {
    slice.baselineDone = true;
    slice.knownKeys = keys;
    slice.issues = issues;
    slice.fresh = [];
    slice.lastMessage = `Línea base tomada: ${issues.length} incidencias que ya estaban.`;
    await persistState();
    return;
  }

  const fresh = diffNewIssues(slice.knownKeys, issues);

  slice.knownKeys = [...new Set([...slice.knownKeys, ...keys])];
  slice.issues = issues;

  if (fresh.length === 0) {
    slice.lastMessage = `Sin novedades. ${issues.length} incidencias seguidas.`;
    await persistState();
    return;
  }

  const pending = new Set(slice.fresh.map((entry) => entry.key));
  for (const issue of fresh) {
    if (!pending.has(issue.key)) {
      slice.fresh.push({ key: issue.key, firstSeenAt: now });
    }
  }

  slice.lastMessage = `${fresh.length} nueva(s): ${fresh.map((issue) => issue.key).join(", ")}`;
  await persistState();

  notifyFresh(target, fresh);
}

function notifyFresh(target, fresh) {
  if (fresh.length === 1) {
    const issue = fresh[0];
    const body = `${issue.key} · ${issue.summary || "sin resumen"}`.slice(0, 240);

    showNotification(`Nueva incidencia en ${target.name}`, body, () => {
      focusMainWindow();
      void openIssue(issue.key);
    });
    return;
  }

  const body = fresh
    .slice(0, 3)
    .map((issue) => `${issue.key} · ${issue.summary || "sin resumen"}`)
    .join("\n")
    .slice(0, 240);

  showNotification(`${fresh.length} nuevas en ${target.name}`, body, () => focusMainWindow());
}

function findIssue(key) {
  for (const slice of Object.values(state.targets)) {
    const issue = slice.issues.find((item) => item.key === key);
    if (issue) {
      return issue;
    }
  }
  return null;
}

async function openIssue(key) {
  const issue = findIssue(key);

  if (!issue) {
    return { ok: false };
  }

  try {
    const url = new URL(issue.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false };
    }
    await shell.openExternal(url.toString());
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/* ------------------------------------------------------------------ windows */

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 740,
    minWidth: 820,
    minHeight: 580,
    title: "JirAlert",
    backgroundColor: "#11161d",
    icon: APP_LOGO,
    show: false,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.once("ready-to-show", () => {
    if (!startHidden) {
      mainWindow.show();
    }
  });

  // Closing the window keeps the watcher alive in the tray, which is the point.
  mainWindow.on("close", (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

/**
 * A separate window that shares the same persistent partition, so a manual
 * login here is immediately usable by the poller. No credentials ever pass
 * through this app.
 */
function openLoginWindow() {
  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return { ok: true };
  }

  const active = config.targets.find((target) => target.id === config.activeTargetId) ?? config.targets[0];

  loginWindow = new BrowserWindow({
    width: 1100,
    height: 820,
    title: "Iniciar sesión en Jira",
    backgroundColor: "#11161d",
    icon: APP_LOGO,
    webPreferences: {
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  loginWindow.loadURL(active?.url ?? targets.DEFAULT_TARGET_URL);

  loginWindow.on("closed", () => {
    loginWindow = null;
    void checkAll();
  });

  return { ok: true };
}

async function probeSession() {
  try {
    const active = config.targets.find((target) => target.id === config.activeTargetId) ?? config.targets[0];
    const parsed = parseTargetUrl(active?.url ?? targets.DEFAULT_TARGET_URL);
    const result = await requestJson(parsed.base, SESSION_PROBE_PATH);
    return result.kind;
  } catch {
    return "config_error";
  }
}

function createTray() {
  const logo = nativeImage.createFromPath(APP_LOGO);
  const icon = logo.isEmpty() ? nativeImage.createEmpty() : logo.resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip("JirAlert");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Mostrar ventana", click: () => focusMainWindow() },
      { label: "Revisar ahora", click: () => void checkAll() },
      { label: "Iniciar sesión en Jira", click: () => openLoginWindow() },
      { type: "separator" },
      {
        label: "Salir",
        click: () => {
          app.isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on("click", () => focusMainWindow());
}

/* ------------------------------------------------------------- autostart */

function loginItemArgs() {
  return app.isPackaged ? [HIDDEN_ARG] : [app.getAppPath(), HIDDEN_ARG];
}

function autostartState() {
  if (process.platform !== "win32") {
    return { enabled: false, supported: false };
  }

  try {
    const settings = app.getLoginItemSettings({ path: process.execPath, args: loginItemArgs() });
    return { enabled: Boolean(settings.openAtLogin), supported: true };
  } catch {
    return { enabled: false, supported: true };
  }
}

function setAutostart(enabled) {
  if (process.platform !== "win32") {
    return { ok: false, error: "El arranque automático solo está implementado para Windows." };
  }

  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: process.execPath,
      args: loginItemArgs(),
    });
    return { ok: true, ...autostartState() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/* ---------------------------------------------------------------------- IPC */

function registerIpc() {
  ipcMain.handle("vigia:snapshot", () => snapshot());

  ipcMain.handle("vigia:check", async () => {
    await checkAll();
    return snapshot();
  });

  ipcMain.handle("config:interval", async (_event, minutes) => {
    try {
      config = targets.withInterval(config, minutes);
      await persistConfig();
      scheduleNext();
      broadcast();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("targets:add", async (_event, input) => {
    try {
      config = targets.addTarget(config, input ?? {});
      await persistConfig();
      broadcast();
      void checkAll();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("targets:rename", async (_event, input) => {
    try {
      config = targets.renameTarget(config, input?.id, input?.name);
      await persistConfig();
      broadcast();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("targets:update", async (_event, input) => {
    try {
      config = targets.updateTargetUrl(config, input?.id, input?.url);
      // A different ticket is a different population: start over so the next
      // check takes a fresh baseline instead of hiding new children.
      state.targets[input.id] = store.targetState();
      await Promise.all([persistConfig(), persistState()]);
      broadcast();
      void checkAll();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("targets:remove", async (_event, input) => {
    try {
      config = targets.removeTarget(config, input?.id);
      delete state.targets[input.id];
      await Promise.all([persistConfig(), persistState()]);
      broadcast();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("targets:activate", async (_event, input) => {
    try {
      config = targets.activateTarget(config, input?.id);
      await persistConfig();
      broadcast();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle("session:login", () => openLoginWindow());

  ipcMain.handle("session:status", async () => ({ kind: await probeSession() }));

  ipcMain.handle("filters:set", (_event, input) => {
    viewFilters = {
      status: String(input?.status ?? ""),
      from: String(input?.from ?? ""),
      to: String(input?.to ?? ""),
    };
    broadcast();
    return snapshot();
  });

  ipcMain.handle("notify:test", () => {
    const active = config.targets.find((target) => target.id === config.activeTargetId) ?? config.targets[0];
    const shown = showNotification(
      `Prueba de ${active?.name ?? "Jira Vigía"}`,
      "Si ves esto, las notificaciones de Windows funcionan.",
      () => focusMainWindow(),
    );
    return { ok: shown };
  });

  ipcMain.handle("window:minimize", () => {
    mainWindow?.minimize();
    return { ok: true };
  });

  ipcMain.handle("window:toggle-maximize", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return { maximized: false };
    }

    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }

    return { maximized: mainWindow.isMaximized() };
  });

  ipcMain.handle("window:close", () => {
    mainWindow?.close();
    return { ok: true };
  });

  ipcMain.handle("autostart:get", () => autostartState());

  ipcMain.handle("autostart:set", (_event, enabled) => setAutostart(enabled));

  ipcMain.handle("issue:open", (_event, key) => openIssue(String(key)));

  ipcMain.handle("fresh:dismiss", async (_event, keys) => {
    const activeId = config.activeTargetId;

    if (!activeId || !state.targets[activeId]) {
      return snapshot();
    }

    const slice = state.targets[activeId];
    const drop = new Set((Array.isArray(keys) ? keys : []).map(String));
    slice.fresh = slice.fresh.filter((entry) => !drop.has(entry.key));
    await persistState();
    broadcast();
    return snapshot();
  });
}

/* ----------------------------------------------------------------- bootstrap */

async function bootstrap() {
  app.setAppUserModelId(APP_ID);
  // No native menu: the app has its own header and its own controls.
  Menu.setApplicationMenu(null);

  // A stable folder name, independent of the display name, so a future rename
  // never orphans the existing state. The previous folder is carried over once.
  const appData = app.getPath("appData");
  const dataFolder = path.join(appData, USER_DATA_FOLDER);
  const previousFolder = path.join(appData, "jira-vigia");

  app.setPath("userData", dataFolder);

  // Electron creates the userData folder before this code runs, so the decision
  // is per data file, never per folder.
  await carryOverData(previousFolder, dataFolder);
  dataDir = app.getPath("userData");
  config = await store.loadConfig(dataDir);
  state = await store.loadState(dataDir, config);

  registerIpc();
  createMainWindow();
  createTray();
  scheduleNext();

  // Give the renderer a moment to subscribe before the first result arrives.
  setTimeout(() => {
    void checkAll();
  }, 2500);
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => focusMainWindow());

  app.whenReady()
    .then(bootstrap)
    .catch((error) => {
      console.error("No se pudo arrancar Jira Vigía:", error);
      app.quit();
    });

  app.on("activate", () => focusMainWindow());

  // The window may be hidden in the tray; quitting is an explicit tray action.
  app.on("window-all-closed", () => {});
}
