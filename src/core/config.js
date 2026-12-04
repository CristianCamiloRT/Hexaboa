'use strict';
const path = require('path');
const os = require('os');
const { readJsonSafe, writeJson } = require('./util');

// HEXABOA_CONFIG_DIR / HEXABOA_HOME permiten aislar pruebas sin tocar la instalación real.
const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

const configDir = process.env.HEXABOA_CONFIG_DIR || path.join(roaming, 'Hexaboa');
const configFile = path.join(configDir, 'config.json');
const defaultHome = path.join(local, 'Hexaboa');

const DEFAULTS = {
  home: defaultHome,
  theme: 'system',
  nodeMirror: 'https://nodejs.org/dist',
  projects: [],
};

let cache = null;

function load() {
  if (!cache) {
    cache = { ...DEFAULTS, ...readJsonSafe(configFile, {}) };
    if (process.env.HEXABOA_HOME) cache.home = process.env.HEXABOA_HOME;
  }
  return cache;
}

function save(patch) {
  cache = { ...load(), ...patch };
  const toDisk = { ...cache };
  if (process.env.HEXABOA_HOME) delete toDisk.home;
  writeJson(configFile, toDisk);
  return cache;
}

const arch = ['x64', 'arm64', 'ia32'].includes(process.arch) ? process.arch : 'x64';

const paths = {
  get home() { return load().home; },
  versions: (rt) => path.join(load().home, 'versions', rt),
  version: (rt, v) => path.join(load().home, 'versions', rt, v),
  current: (rt) => path.join(load().home, 'current', rt),
  get cache() { return path.join(load().home, 'cache'); },
};

module.exports = { configDir, configFile, defaultHome, DEFAULTS, load, save, paths, arch };
