'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('hub', {
  getLibrary: () => ipcRenderer.invoke('get-library'),
  rescan: () => ipcRenderer.invoke('rescan'),
  action: (kind, id) => ipcRenderer.invoke('action', kind, id),
  getDetails: (id) => ipcRenderer.invoke('get-details', id),
  openLink: (url) => ipcRenderer.invoke('open-link', url),
  getFree: () => ipcRenderer.invoke('get-free'),
  refreshFree: () => ipcRenderer.invoke('refresh-free'),
  claimFree: (id) => ipcRenderer.invoke('claim-free', id),
  onFree: (cb) => ipcRenderer.on('free', (_e, f) => cb(f)),
  onFreeState: (cb) => ipcRenderer.on('free-state', (_e, v) => cb(v)),
  onOpenFree: (cb) => ipcRenderer.on('open-free', () => cb()),
  getAccounts: () => ipcRenderer.invoke('accounts-get'),
  linkAccount: (store) => ipcRenderer.invoke('account-link', store),
  unlinkAccount: (store) => ipcRenderer.invoke('account-unlink', store),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),
  onLibrary: (cb) => ipcRenderer.on('library', (_e, lib) => cb(lib)),
  onScanState: (cb) => ipcRenderer.on('scan-state', (_e, v) => cb(v)),
});
