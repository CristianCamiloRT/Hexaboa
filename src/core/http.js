'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let fetchImpl = (...a) => fetch(...a);
/** Electron inyecta net.fetch para respetar el proxy del sistema. */
function setFetch(f) { fetchImpl = f; }

async function request(url, signal) {
  let res;
  try {
    res = await fetchImpl(url, { signal, redirect: 'follow' });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error(`Sin conexión con ${new URL(url).host} (${e.message})`);
  }
  if (!res.ok) throw new Error(`${new URL(url).host} respondió ${res.status} para ${url}`);
  return res;
}

const getJson = async (url, { signal } = {}) => (await request(url, signal)).json();
const getText = async (url, { signal } = {}) => (await request(url, signal)).text();

/**
 * Descarga a disco calculando el hash al vuelo.
 * onProgress({received,total,speed}) — speed en bytes/s.
 */
async function download(url, dest, { signal, onProgress, algo = 'sha256' } = {}) {
  const res = await request(url, signal);
  const total = Number(res.headers.get('content-length')) || 0;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const out = fs.createWriteStream(dest);
  const hash = crypto.createHash(algo);
  const reader = res.body.getReader();
  let received = 0;
  let lastT = Date.now();
  let lastBytes = 0;
  let speed = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (signal && signal.aborted) throw Object.assign(new Error('Cancelado'), { name: 'AbortError' });
      hash.update(value);
      received += value.length;
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      const now = Date.now();
      if (now - lastT >= 200) {
        speed = ((received - lastBytes) * 1000) / (now - lastT);
        lastT = now;
        lastBytes = received;
        if (onProgress) onProgress({ received, total, speed });
      }
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
    if (total && received !== total) throw new Error('La descarga quedó incompleta');
    if (onProgress) onProgress({ received, total: total || received, speed });
    const digest = hash.digest();
    return { size: received, hex: digest.toString('hex'), base64: digest.toString('base64') };
  } catch (e) {
    out.destroy();
    try { reader.cancel().catch(() => {}); } catch { /* ya cerrado */ }
    fs.rm(dest, { force: true }, () => {});
    throw e;
  }
}

module.exports = { setFetch, getJson, getText, download };
