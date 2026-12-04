'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { getJson, getText } = require('./http');
const { load, paths, arch } = require('./config');
const { compareVersions, readJsonSafe, writeJson } = require('./util');

const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const TTL = 10 * 60 * 1000;

function run(file, args, { signal, timeout, cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { signal, timeout, cwd, env, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          if (err.name === 'AbortError' || err.code === 'ABORT_ERR') {
            return reject(Object.assign(new Error('Cancelado'), { name: 'AbortError' }));
          }
          return reject(new Error((stderr || err.message).toString().trim().split('\n').slice(-3).join(' ')));
        }
        resolve(stdout.toString());
      });
  });
}

/** Ciclos de vida (fin de soporte) desde endoflife.date; opcional, nunca bloquea. */
async function lifecycle(product) {
  try {
    const data = await getJson(`https://endoflife.date/api/${product}.json`, { signal: AbortSignal.timeout(8000) });
    const map = {};
    for (const c of data) map[c.cycle] = c;
    return map;
  } catch {
    return {};
  }
}

const past = (d) => typeof d === 'string' && new Date(d).getTime() < Date.now();

/** Envuelve la consulta con caché en memoria y copia en disco para trabajar sin conexión. */
function cached(name, fetcher) {
  let mem = null;
  return async function list(force = false) {
    if (!force && mem && Date.now() - mem.fetchedAt < TTL) return mem;
    const file = path.join(paths.cache, `index-${name}.json`);
    try {
      mem = { versions: await fetcher(), fetchedAt: Date.now(), stale: false };
      try { writeJson(file, mem); } catch { /* caché opcional */ }
      return mem;
    } catch (e) {
      const disk = readJsonSafe(file, null);
      if (disk) return { ...disk, stale: true, error: e.message };
      throw e;
    }
  };
}

/* ------------------------------- Node.js ------------------------------- */

const nodeMirror = () => String(load().nodeMirror || 'https://nodejs.org/dist').replace(/\/+$/, '');

const node = {
  id: 'node',
  label: 'Node.js',
  exe: 'node.exe',
  binDirs: (dir) => [dir],

  list: cached('node', async () => {
    const [index, life] = await Promise.all([getJson(`${nodeMirror()}/index.json`), lifecycle('nodejs')]);
    const key = `win-${arch === 'ia32' ? 'x86' : arch}-zip`;
    return index
      .filter((r) => Array.isArray(r.files) && r.files.includes(key))
      .map((r) => {
        const version = r.version.replace(/^v/, '');
        const line = version.split('.')[0];
        const c = life[line];
        return {
          version,
          line,
          date: r.date,
          lts: r.lts || null,
          security: !!r.security,
          npm: r.npm || null,
          prerelease: version.includes('-'),
          eol: c ? past(c.eol) : null,
        };
      })
      .sort((a, b) => compareVersions(b.version, a.version));
  }),

  async resolveDownload(version, { signal } = {}) {
    const a = arch === 'ia32' ? 'x86' : arch;
    const filename = `node-v${version}-win-${a}.zip`;
    const base = `${nodeMirror()}/v${version}`;
    const sums = await getText(`${base}/SHASUMS256.txt`, { signal });
    const line = sums.split('\n').find((l) => l.trim().endsWith(filename));
    if (!line) throw new Error(`Node ${version} no tiene paquete para Windows ${a}`);
    return { url: `${base}/${filename}`, filename, algo: 'sha256', encoding: 'hex', digest: line.trim().split(/\s+/)[0] };
  },

  extract: (archive, dest, { signal } = {}) =>
    run(TAR, ['-xf', archive, '-C', dest, '--strip-components', '1'], { signal }),

  async postInstall() { /* nada: el zip oficial ya trae npm, npx y corepack */ },
};

/* -------------------------------- Python ------------------------------- */

const pyPackage = { x64: 'python', arm64: 'pythonarm64', ia32: 'pythonx86' }[arch];
const pyCatalog = new Map(); // version -> url del catálogo (contiene el hash)

const python = {
  id: 'python',
  label: 'Python',
  exe: 'python.exe',
  binDirs: (dir) => [dir, path.join(dir, 'Scripts')],

  list: cached('python', async () => {
    const reg = `https://api.nuget.org/v3/registration5-gz-semver2/${pyPackage}/index.json`;
    const [index, life] = await Promise.all([getJson(reg), lifecycle('python')]);
    const pages = await Promise.all(index.items.map((p) => (p.items ? p : getJson(p['@id']))));
    const out = [];
    for (const page of pages) {
      for (const leaf of page.items) {
        const c = leaf.catalogEntry;
        if (!c || c.listed === false) continue;
        const version = c.version;
        const line = version.split('.').slice(0, 2).join('.');
        const cyc = life[line];
        const prerelease = version.includes('-');
        out.push({
          version,
          line,
          date: (c.published || '').slice(0, 10),
          lts: null,
          prerelease,
          eol: cyc ? past(cyc.eol) : null,
          phase: prerelease ? 'pre' : !cyc ? null : past(cyc.eol) ? 'eol' : past(cyc.support) ? 'security' : 'bugfix',
          catalog: c['@id'],
        });
      }
    }
    return out.sort((a, b) => compareVersions(b.version, a.version));
  }),

  async resolveDownload(version, { signal } = {}) {
    const v = version.toLowerCase();
    const filename = `${pyPackage}.${v}.nupkg`;
    const url = `https://api.nuget.org/v3-flatcontainer/${pyPackage}/${v}/${filename}`;
    let digest = null;
    try {
      let catalog = pyCatalog.get(version);
      if (!catalog) {
        const found = (await python.list()).versions.find((x) => x.version === version);
        catalog = found && found.catalog;
      }
      if (catalog) {
        const leaf = await getJson(catalog, { signal });
        if (String(leaf.packageHashAlgorithm).toUpperCase() === 'SHA512') digest = leaf.packageHash;
      }
    } catch (e) {
      if (e.name === 'AbortError') throw e;
    }
    return { url, filename, algo: 'sha512', encoding: 'base64', digest };
  },

  // El paquete oficial de python.org en NuGet trae la instalación completa dentro de "tools/".
  extract: (archive, dest, { signal } = {}) =>
    run(TAR, ['-xf', archive, '-C', dest, '--strip-components', '1', 'tools'], { signal }),

  async postInstall(dir) {
    const scripts = path.join(dir, 'Scripts');
    if (fs.existsSync(path.join(scripts, 'pip.exe'))) return;
    if (!fs.existsSync(path.join(dir, 'Lib', 'site-packages', 'pip'))) {
      const env = { ...process.env };
      delete env.PYTHONHOME;
      delete env.PYTHONPATH;
      try {
        await run(path.join(dir, 'python.exe'), ['-m', 'ensurepip', '--default-pip'], { timeout: 180000, env, cwd: dir });
      } catch { /* versiones muy antiguas no traen ensurepip; no impide usar Python */ }
      if (fs.existsSync(path.join(scripts, 'pip.exe'))) return;
    }
    // El paquete trae el módulo pip pero no el comando: se crea un lanzador relativo,
    // que sigue funcionando aunque la carpeta se mueva.
    fs.mkdirSync(scripts, { recursive: true });
    for (const name of ['pip', 'pip3']) {
      fs.writeFileSync(path.join(scripts, `${name}.cmd`), '@"%~dp0..\\python.exe" -m pip %*\r\n');
    }
  },
};

module.exports = { node, python, providers: { node, python }, run };
