'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const METHODS = [
  'state', 'available', 'install', 'cancel', 'setGlobal', 'uninstall', 'openFolder', 'openTerminal', 'openExternal',
  'pathStatus', 'pathEnable', 'pathDisable', 'openEnvEditor', 'setConfig', 'chooseHome',
  'projectsScan', 'projectsAdd', 'projectsRemove', 'openPath',
];

const api = {};
for (const m of METHODS) {
  api[m] = async (...args) => {
    const r = await ipcRenderer.invoke(m, ...args);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };
}
api.onTask = (cb) => ipcRenderer.on('task', (_e, t) => cb(t));

contextBridge.exposeInMainWorld('api', api);
