"use strict";

/**
 * The only bridge between the renderer and the main process.
 * Deliberately narrow: no node APIs, no filesystem, no shell.
 */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("vigia", {
  getSnapshot: () => ipcRenderer.invoke("vigia:snapshot"),
  checkNow: () => ipcRenderer.invoke("vigia:check"),

  setInterval: (minutes) => ipcRenderer.invoke("config:interval", minutes),

  addTarget: (input) => ipcRenderer.invoke("targets:add", input),
  renameTarget: (input) => ipcRenderer.invoke("targets:rename", input),
  updateTarget: (input) => ipcRenderer.invoke("targets:update", input),
  removeTarget: (input) => ipcRenderer.invoke("targets:remove", input),
  activateTarget: (input) => ipcRenderer.invoke("targets:activate", input),

  login: () => ipcRenderer.invoke("session:login"),
  sessionStatus: () => ipcRenderer.invoke("session:status"),
  testNotification: () => ipcRenderer.invoke("notify:test"),

  openIssue: (key) => ipcRenderer.invoke("issue:open", key),
  dismiss: (keys) => ipcRenderer.invoke("fresh:dismiss", keys),
  setFilters: (input) => ipcRenderer.invoke("filters:set", input),

  // Frameless window controls.
  minimize: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("window:toggle-maximize"),
  closeWindow: () => ipcRenderer.invoke("window:close"),

  autostartGet: () => ipcRenderer.invoke("autostart:get"),
  autostartSet: (enabled) => ipcRenderer.invoke("autostart:set", enabled),

  onUpdate: (handler) => {
    ipcRenderer.on("vigia:update", (_event, payload) => handler(payload));
  },
});
