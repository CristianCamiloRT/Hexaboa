'use strict';
const fs = require('fs');
const path = require('path');
const { providers } = require('./providers');
const manager = require('./manager');
const { matchSpec } = require('./util');

const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
const firstLine = (txt) => (txt || '').split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#')) || null;

/** Detecta qué versión pide un proyecto según sus archivos de configuración habituales. */
function detect(dir) {
  const found = {};
  let s;
  if ((s = firstLine(read(path.join(dir, '.nvmrc'))))) found.node = { spec: s, source: '.nvmrc' };
  else if ((s = firstLine(read(path.join(dir, '.node-version'))))) found.node = { spec: s, source: '.node-version' };
  else {
    try {
      const pkg = JSON.parse(read(path.join(dir, 'package.json')) || '{}');
      if (pkg.engines && typeof pkg.engines.node === 'string') found.node = { spec: pkg.engines.node, source: 'package.json (engines)' };
      else if (pkg.name || pkg.dependencies) found.node = { spec: null, source: 'package.json' };
    } catch { /* package.json inválido */ }
  }
  if ((s = firstLine(read(path.join(dir, '.python-version'))))) found.python = { spec: s, source: '.python-version' };
  else {
    const m = /requires-python\s*=\s*["']([^"']+)["']/.exec(read(path.join(dir, 'pyproject.toml')) || '');
    if (m) found.python = { spec: m[1], source: 'pyproject.toml' };
    else if (['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile'].some((f) => fs.existsSync(path.join(dir, f)))) {
      found.python = { spec: null, source: 'proyecto Python' };
    }
  }
  return found;
}

async function scan(dirs) {
  const available = {};
  const out = [];
  for (const dir of dirs) {
    const exists = fs.existsSync(dir);
    const item = { path: dir, name: path.basename(dir) || dir, exists, runtimes: {} };
    if (exists) {
      const found = detect(dir);
      for (const [rt, req] of Object.entries(found)) {
        const installed = manager.listInstalled(rt);
        const info = { ...req, installed: null, suggest: null };
        if (req.spec) {
          const hit = matchSpec(req.spec, installed.map((i) => ({ ...i, prerelease: i.version.includes('-') })));
          info.installed = hit ? hit.version : null;
          if (!hit) {
            try {
              available[rt] = available[rt] || (await providers[rt].list()).versions;
              const sug = matchSpec(req.spec, available[rt]);
              info.suggest = sug ? sug.version : null;
            } catch { /* sin conexión: no hay sugerencia */ }
          }
        } else {
          info.installed = manager.getCurrent(rt);
        }
        item.runtimes[rt] = info;
      }
    }
    out.push(item);
  }
  return out;
}

module.exports = { detect, scan };
