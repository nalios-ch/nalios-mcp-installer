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
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),
  showItem: (p) => ipcRenderer.invoke('shell:showItem', p),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
});
