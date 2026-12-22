'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  envInfo: () => ipcRenderer.invoke('env:info'),
  prereqs: () => ipcRenderer.invoke('env:prereqs'),
  analyze: (url) => ipcRenderer.invoke('odoo:analyze', url),
  testLogin: (params) => ipcRenderer.invoke('odoo:test', params),
  install: (payload) => ipcRenderer.invoke('install:run', payload),
  onStep: (cb) => ipcRenderer.on('install:step', (_e, d) => cb(d)),
  onLog: (cb) => ipcRenderer.on('install:log', (_e, d) => cb(d)),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  updatePage: () => ipcRenderer.invoke('update:page'),
  onUpdateProgress: (cb) => ipcRenderer.on('update:progress', (_e, pct) => cb(pct)),
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),
  showItem: (p) => ipcRenderer.invoke('shell:showItem', p),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
});
