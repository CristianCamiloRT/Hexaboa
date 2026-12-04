'use strict';
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, net, nativeTheme } = require('electron');

const config = require('../core/config');
app.setPath('userData', path.join(config.configDir, 'app'));

const http = require('../core/http');
const { providers } = require('../core/providers');
const manager = require('../core/manager');
const winenv = require('../core/winenv');
const projects = require('../core/projects');

let win = null;
const tasks = new Map(); // key -> { key, runtime, version, phase, received, total, speed, controller }

const send = (channel, data) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
};
const publicTask = ({ controller, ...t }) => t;

function snapshot() {
  const cfg = config.load();
  const runtimes = {};
  for (const rt of Object.keys(providers)) {
    runtimes[rt] = { label: providers[rt].label, current: manager.getCurrent(rt), installed: manager.listInstalled(rt) };
  }
  return {
    home: cfg.home,
    defaultHome: config.defaultHome,
    arch: config.arch,
    appVersion: app.getVersion(),
    config: { theme: cfg.theme, nodeMirror: cfg.nodeMirror, projects: cfg.projects },
    runtimes,
    tasks: [...tasks.values()].map(publicTask),
  };
}

function startInstall(runtime, version) {
  const key = `${runtime}@${version}`;
  if (tasks.has(key)) return;
  const controller = new AbortController();
  const task = { key, runtime, version, phase: 'metadata', received: 0, total: 0, speed: 0, controller };
  tasks.set(key, task);
  send('task', publicTask(task));
  manager.install(runtime, version, {
    signal: controller.signal,
    onProgress: (p) => {
      Object.assign(task, p);
      send('task', publicTask(task));
    },
  }).then((result) => {
    tasks.delete(key);
    send('task', { key, runtime, version, phase: 'done', result });
  }).catch((e) => {
    tasks.delete(key);
    const cancelled = e.name === 'AbortError' || controller.signal.aborted;
    send('task', { key, runtime, version, phase: cancelled ? 'cancelled' : 'error', error: e.message });
  });
}

const handlers = {
  state: () => snapshot(),
  available: (rt, force) => providers[rt].list(!!force),
  install: (rt, version) => { startInstall(rt, version); },
  cancel: (rt, version) => {
    const t = tasks.get(`${rt}@${version}`);
    if (t) t.controller.abort();
  },
  setGlobal: (rt, version) => { manager.setGlobal(rt, version); return snapshot(); },
  uninstall: async (rt, version) => {
    const label = `${providers[rt].label} ${version}`;
    const isGlobal = manager.getCurrent(rt) === version;
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Desinstalar', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      title: 'Desinstalar',
      message: `¿Desinstalar ${label}?`,
      detail: (isGlobal ? 'Es la versión global actual: después tendrás que elegir otra.\n\n' : '')
        + 'Se eliminará su carpeta, incluidos los paquetes instalados dentro de ella.',
    });
    if (response !== 0) return null;
    await manager.uninstall(rt, version);
    return snapshot();
  },
  openFolder: (rt, version) => shell.openPath(version ? config.paths.version(rt, version) : config.paths.home),
  openTerminal: (opts) => winenv.openTerminal(opts || {}),
  openExternal: (url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
  },

  pathStatus: () => winenv.status(),
  pathEnable: () => winenv.enable(),
  pathDisable: () => winenv.disable(),
  openEnvEditor: () => winenv.openEnvEditor(),

  setConfig: (patch) => {
    const clean = {};
    if (['system', 'light', 'dark'].includes(patch.theme)) {
      clean.theme = patch.theme;
      nativeTheme.themeSource = patch.theme;
    }
    if (typeof patch.nodeMirror === 'string') {
      const url = patch.nodeMirror.trim() || config.DEFAULTS.nodeMirror;
      if (!/^https?:\/\//.test(url)) throw new Error('El mirror debe ser una URL http(s)');
      clean.nodeMirror = url;
    }
    config.save(clean);
    return snapshot();
  },
  chooseHome: async () => {
    if (tasks.size) throw new Error('Espera a que terminen las instalaciones en curso.');
    const r = await dialog.showOpenDialog(win, {
      title: 'Carpeta donde Hexaboa guardará las versiones',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: config.load().home,
    });
    if (r.canceled || !r.filePaths[0]) return null;
    let home = r.filePaths[0];
    if (path.basename(home).toLowerCase() !== 'hexaboa' && fs.readdirSync(home).length) home = path.join(home, 'Hexaboa');
    if (home === config.load().home) return null;
    const st = await winenv.status();
    const old = winenv.managedEntries();
    if (st.integrated) await winenv.disable(old);
    config.save({ home });
    fs.mkdirSync(home, { recursive: true });
    if (st.integrated) await winenv.enable();
    return snapshot();
  },

  projectsScan: () => projects.scan(config.load().projects),
  projectsAdd: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Agregar proyecto', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const list = config.load().projects;
    if (!list.includes(r.filePaths[0])) config.save({ projects: [...list, r.filePaths[0]] });
    return projects.scan(config.load().projects);
  },
  projectsRemove: (dir) => {
    config.save({ projects: config.load().projects.filter((p) => p !== dir) });
    return projects.scan(config.load().projects);
  },
  openPath: (dir) => {
    if (config.load().projects.includes(dir)) return shell.openPath(dir);
  },
};

function createWindow() {
  win = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Hexaboa',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14161a' : '#f5f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (!tasks.size) return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Seguir instalando', 'Salir'], defaultId: 0, cancelId: 0,
      message: 'Hay instalaciones en curso', detail: 'Si sales ahora se cancelarán.',
    });
    if (r === 0) e.preventDefault();
    else for (const t of tasks.values()) t.controller.abort();
  });
  if (process.env.HEXABOA_SHOTS) require('./devshots')(win, process.env.HEXABOA_SHOTS);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(async () => {
    http.setFetch((url, opts) => net.fetch(url, opts));
    nativeTheme.themeSource = config.load().theme;
    Menu.setApplicationMenu(null);
    for (const [name, fn] of Object.entries(handlers)) {
      ipcMain.handle(name, async (_e, ...args) => {
        try {
          return { ok: true, data: await fn(...args) };
        } catch (e) {
          return { ok: false, error: e.message || String(e) };
        }
      });
    }
    await manager.cleanup();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
