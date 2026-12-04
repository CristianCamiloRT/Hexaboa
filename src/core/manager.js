'use strict';
const fs = require('fs');
const path = require('path');
const { paths } = require('./config');
const { providers } = require('./providers');
const { download } = require('./http');
const { compareVersions, isVersionString, dirSize, retryBusy, readJsonSafe, writeJson } = require('./util');

const META = '.hexaboa.json';

function provider(rt) {
  const p = providers[rt];
  if (!p) throw new Error(`Runtime desconocido: ${rt}`);
  return p;
}

function checkVersion(v) {
  if (!isVersionString(v)) throw new Error(`Versión no válida: ${v}`);
  return v;
}

const isInstalled = (rt, v) => fs.existsSync(path.join(paths.version(rt, v), provider(rt).exe));

function listInstalled(rt) {
  const p = provider(rt);
  let names = [];
  try {
    names = fs.readdirSync(paths.versions(rt));
  } catch { /* aún no hay nada instalado */ }
  return names
    .filter((n) => isVersionString(n) && fs.existsSync(path.join(paths.version(rt, n), p.exe)))
    .map((version) => {
      const meta = readJsonSafe(path.join(paths.version(rt, version), META), {});
      return { version, sizeBytes: meta.sizeBytes || null, installedAt: meta.installedAt || null };
    })
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** Versión global = destino del enlace (junction) current\<runtime>. */
function getCurrent(rt) {
  try {
    const target = fs.readlinkSync(paths.current(rt)).replace(/[\\/]+$/, '');
    const version = path.basename(target);
    return isVersionString(version) && isInstalled(rt, version) ? version : null;
  } catch {
    return null;
  }
}

function removeLink(link) {
  let st;
  try {
    st = fs.lstatSync(link);
  } catch {
    return;
  }
  if (!st.isSymbolicLink()) {
    throw new Error(`${link} existe y no es un enlace creado por Hexaboa; no se modificará.`);
  }
  try {
    fs.unlinkSync(link);
  } catch {
    fs.rmdirSync(link); // sin "recursive": solo elimina el enlace, nunca el contenido
  }
}

/** Las junctions no requieren permisos de administrador (a diferencia de nvm-windows). */
function setGlobal(rt, version) {
  checkVersion(version);
  if (!isInstalled(rt, version)) throw new Error(`${provider(rt).label} ${version} no está instalada`);
  const link = paths.current(rt);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  removeLink(link);
  fs.symlinkSync(paths.version(rt, version), link, 'junction');
  return version;
}

function clearGlobal(rt) {
  removeLink(paths.current(rt));
}

async function uninstall(rt, version) {
  checkVersion(version);
  const dir = paths.version(rt, version);
  if (!fs.existsSync(dir)) return;
  const wasCurrent = getCurrent(rt) === version;
  // Renombrar primero: si algún proceso la está usando falla aquí sin dejar la versión a medias.
  const trash = path.join(paths.versions(rt), `.del-${version}-${Date.now()}`);
  try {
    await retryBusy(() => fs.promises.rename(dir, trash), 3);
  } catch (e) {
    throw new Error(`No se pudo desinstalar ${provider(rt).label} ${version}: está en uso. Cierra los programas o terminales que la utilicen e inténtalo de nuevo.`);
  }
  if (wasCurrent) clearGlobal(rt);
  await retryBusy(() => fs.promises.rm(trash, { recursive: true, force: true }));
}

/** Limpia restos de instalaciones interrumpidas. */
async function cleanup() {
  for (const rt of Object.keys(providers)) {
    let names = [];
    try { names = fs.readdirSync(paths.versions(rt)); } catch { continue; }
    for (const n of names.filter((x) => x.startsWith('.tmp-') || x.startsWith('.del-'))) {
      await fs.promises.rm(path.join(paths.versions(rt), n), { recursive: true, force: true }).catch(() => {});
    }
  }
  await fs.promises.rm(path.join(paths.cache, 'downloads'), { recursive: true, force: true }).catch(() => {});
}

/**
 * Descarga, verifica, extrae y registra una versión.
 * onProgress({phase, received?, total?, speed?}) — phase: metadata|download|verify|extract|finalize
 */
async function install(rt, version, { signal, onProgress = () => {} } = {}) {
  const p = provider(rt);
  checkVersion(version);
  if (isInstalled(rt, version)) throw new Error(`${p.label} ${version} ya está instalada`);
  const dest = paths.version(rt, version);
  const tmp = path.join(paths.versions(rt), `.tmp-${version}`);
  let archive = null;
  try {
    onProgress({ phase: 'metadata' });
    const info = await p.resolveDownload(version, { signal });
    archive = path.join(paths.cache, 'downloads', info.filename);

    onProgress({ phase: 'download', received: 0, total: 0, speed: 0 });
    const got = await download(info.url, archive, {
      signal, algo: info.algo, onProgress: (d) => onProgress({ phase: 'download', ...d }),
    });

    onProgress({ phase: 'verify' });
    if (info.digest && got[info.encoding].toLowerCase() !== info.digest.toLowerCase()) {
      throw new Error('La verificación de integridad falló: el archivo descargado no coincide con el publicado. No se instaló.');
    }

    onProgress({ phase: 'extract' });
    await fs.promises.rm(tmp, { recursive: true, force: true });
    await fs.promises.rm(dest, { recursive: true, force: true });
    await fs.promises.mkdir(tmp, { recursive: true });
    await p.extract(archive, tmp, { signal });
    if (!fs.existsSync(path.join(tmp, p.exe))) throw new Error(`El paquete no contiene ${p.exe}`);
    await retryBusy(() => fs.promises.rename(tmp, dest));

    onProgress({ phase: 'finalize' });
    await p.postInstall(dest);
    writeJson(path.join(dest, META), {
      version,
      installedAt: new Date().toISOString(),
      sizeBytes: await dirSize(dest),
      verified: !!info.digest,
      source: info.url,
    });
    let becameGlobal = false;
    if (!getCurrent(rt)) {
      setGlobal(rt, version);
      becameGlobal = true;
    }
    return { version, becameGlobal, verified: !!info.digest };
  } catch (e) {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    if (archive) await fs.promises.rm(archive, { force: true }).catch(() => {});
  }
}

module.exports = { listInstalled, isInstalled, getCurrent, setGlobal, clearGlobal, install, uninstall, cleanup };
