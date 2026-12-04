'use strict';
const fs = require('fs');
const path = require('path');

/** "v22.11.0-rc.1" -> { nums:[22,11,0], pre:'rc.1' } */
function parseVersion(v) {
  const s = String(v).trim().replace(/^v/i, '');
  const i = s.indexOf('-');
  const main = i === -1 ? s : s.slice(0, i);
  const pre = i === -1 ? '' : s.slice(i + 1);
  const nums = main.split('.').map((n) => parseInt(n, 10) || 0);
  while (nums.length < 3) nums.push(0);
  return { nums, pre };
}

/** Orden ascendente; las pre-releases van antes que su versión final. */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pa.nums[i] || 0) - (pb.nums[i] || 0);
    if (d) return d;
  }
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  return pa.pre.localeCompare(pb.pre, undefined, { numeric: true });
}

const isVersionString = (v) => /^\d+(\.\d+){1,3}(-[0-9A-Za-z.+-]+)?$/.test(v);

/**
 * Resuelve una especificación (".nvmrc", engines, requires-python…) contra una lista
 * de versiones [{version, lts?, prerelease?}]. Devuelve la mejor coincidencia o null.
 */
function matchSpec(spec, list) {
  const s = String(spec || '').trim().toLowerCase();
  if (!s) return null;
  const sorted = [...list].sort((a, b) => compareVersions(b.version, a.version));
  const stable = sorted.filter((v) => !v.prerelease);

  if (s === 'lts' || s.startsWith('lts/')) {
    const name = s.slice(4);
    return stable.find((v) => v.lts && (!name || name === '*' || String(v.lts).toLowerCase() === name)) || null;
  }
  if (['node', 'latest', 'current', 'stable', '*'].includes(s)) return stable[0] || null;

  const exact = sorted.find((v) => v.version.toLowerCase() === s.replace(/^v/, ''));
  if (exact) return exact;

  const alternatives = s.split('||').map((part) => {
    const re = /(>=|<=|>|<|\^|~=|~|===?|=|!=)?\s*v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/g;
    const preds = [];
    let m;
    while ((m = re.exec(part))) {
      const op = m[1] || '';
      const num = (x) => (x === undefined || x === 'x' || x === '*' ? null : parseInt(x, 10));
      const maj = parseInt(m[2], 10);
      const min = num(m[3]);
      const pat = num(m[4]);
      const base = `${maj}.${min || 0}.${pat || 0}`;
      const prefix = (n) => n[0] === maj && (min === null || n[1] === min) && (pat === null || n[2] === pat);
      preds.push((ver) => {
        const n = parseVersion(ver).nums;
        const c = compareVersions(ver, base);
        switch (op) {
          case '>=': return c >= 0;
          case '>': return min === null ? n[0] > maj : pat === null ? c > 0 && !prefix(n) : c > 0;
          case '<=': return c <= 0 || prefix(n);
          case '<': return c < 0;
          case '!=': return !prefix(n);
          case '^': return n[0] === maj && c >= 0;
          case '~': return n[0] === maj && (min === null || n[1] === min) && c >= 0;
          case '~=': return n[0] === maj && (pat === null || n[1] === min) && c >= 0;
          default: return prefix(n);
        }
      });
    }
    return preds;
  }).filter((p) => p.length);

  if (!alternatives.length) return null;
  return stable.find((v) => alternatives.some((preds) => preds.every((p) => p(v.version)))) || null;
}

async function dirSize(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) total += await dirSize(p);
    else {
      try {
        total += (await fs.promises.stat(p)).size;
      } catch { /* archivo desaparecido */ }
    }
  }
  return total;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Reintenta operaciones de archivos que Windows bloquea momentáneamente (antivirus, indexador). */
async function retryBusy(fn, tries = 8) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
      await sleep(250 * (i + 1));
    }
  }
}

function readJsonSafe(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

module.exports = {
  parseVersion, compareVersions, isVersionString, matchSpec,
  dirSize, sleep, retryBusy, readJsonSafe, writeJson,
};
