'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('porty', {
  platform: process.platform,
  getState: call('porty:get-state'),
  refresh: call('porty:refresh'),
  setLive: call('porty:set-live'),
  getSettings: call('porty:get-settings'),
  setSettings: call('porty:set-settings'),
  getReservations: call('porty:get-reservations'),
  setReservation: call('porty:set-reservation'),
  probe: call('porty:probe'),
  copy: call('porty:copy'),
  openUrl: call('porty:open-url'),
  reveal: call('porty:reveal'),
  kill: call('porty:kill'),
  setLabel: call('porty:set-label'),
  hostsGet: call('porty:hosts-get'),
  hostAdd: call('porty:host-add'),
  hostRemove: call('porty:host-remove'),
  setTarget: call('porty:set-target'),
  changesClear: call('porty:changes-clear'),
  exportPorts: call('porty:export'),
  assistantGet: call('porty:assistant-get'),
  assistantSet: call('porty:assistant-set'),
  assistantChat: call('porty:assistant-chat'),
  assistantPull: call('porty:assistant-pull'),
  assistantWarm: call('porty:assistant-warm'),
  openOllamaSite: call('porty:open-ollama-site'),
  onAssistantDelta(cb) {
    const fn = (_e, d) => cb(d);
    ipcRenderer.on('porty:assistant-delta', fn);
    return () => ipcRenderer.removeListener('porty:assistant-delta', fn);
  },
  onAssistantPull(cb) {
    const fn = (_e, d) => cb(d);
    ipcRenderer.on('porty:assistant-pull', fn);
    return () => ipcRenderer.removeListener('porty:assistant-pull', fn);
  },
  onScan(cb) {
    const fn = (_e, data) => cb(data);
    ipcRenderer.on('porty:scan', fn);
    return () => ipcRenderer.removeListener('porty:scan', fn);
  }
});
