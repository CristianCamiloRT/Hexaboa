'use strict';
// Prueba de extremo a extremo del núcleo en una carpeta aislada (no toca el PATH ni la instalación real).
// Uso: node scripts/core-test.js [carpeta]
const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFileSync } = require('child_process');

const root = process.argv[2] || path.join(os.tmpdir(), 'hexaboa-test');
process.env.HEXABOA_HOME = path.join(root, 'home');
process.env.HEXABOA_CONFIG_DIR = path.join(root, 'config');

const assert = require('assert');
const { providers } = require('../src/core/providers');
const manager = require('../src/core/manager');
const { paths } = require('../src/core/config');
const { matchSpec, compareVersions } = require('../src/core/util');

(async () => {
  // Resolución de especificaciones
  const L = ['22.11.0', '22.3.0', '20.18.1', '18.20.5', '23.0.0-rc.1'].map((version) => ({
    version, prerelease: version.includes('-'), lts: version.startsWith('20') ? 'Iron' : null }));
  assert.equal(matchSpec('v22', L).version, '22.11.0');
  assert.equal(matchSpec('>=18 <21', L).version, '20.18.1');
  assert.equal(matchSpec('^18.0.0 || ^20.0.0', L).version, '20.18.1');
  assert.equal(matchSpec('lts/*', L).version, '20.18.1');
  assert.equal(matchSpec('~=22.3', L).version, '22.11.0');
  assert.equal(matchSpec('>=3.10,<3.13', [{ version: '3.13.1' }, { version: '3.12.7' }]).version, '3.12.7');
  assert.equal(matchSpec('19', L), null);
  assert(compareVersions('23.0.0-rc.1', '23.0.0') < 0);
  console.log('ok  especificaciones de versión');

  for (const rt of ['node', 'python']) {
    const p = providers[rt];
    const { versions } = await p.list();
    const stable = versions.filter((v) => !v.prerelease);
    console.log(`ok  ${p.label}: ${versions.length} versiones; última estable ${stable[0].version}`);
    // dos versiones: la más reciente y la más reciente de la línea anterior
    const picks = [stable[0], stable.find((v) => v.line !== stable[0].line)];
    for (const v of picks) {
      if (manager.isInstalled(rt, v.version)) continue;
      let last = '';
      const r = await manager.install(rt, v.version, {
        onProgress: (e) => {
          if (e.phase !== last) { last = e.phase; process.stdout.write(`    ${v.version}: ${e.phase}\n`); }
        },
      });
      assert(r.verified, 'se esperaba verificación de integridad');
    }
    for (const v of picks) {
      manager.setGlobal(rt, v.version);
      assert.equal(manager.getCurrent(rt), v.version);
      const out = execFileSync(path.join(paths.current(rt), p.exe), ['--version']).toString().trim();
      assert(out.includes(v.version), `${out} no coincide con ${v.version}`);
      console.log(`ok  ${p.label} global -> ${out}`);
    }
    if (rt === 'python') {
      const pip = execFileSync(path.join(paths.current(rt), 'python.exe'), ['-m', 'pip', '--version']).toString().trim();
      console.log(`ok  ${pip.split(' from')[0]}; pip.exe: ${fs.existsSync(path.join(paths.current(rt), 'Scripts', 'pip.exe'))}`);
      const mods = execFileSync(path.join(paths.current(rt), 'python.exe'),
        ['-c', 'import venv, ssl, sqlite3, ctypes\ntry:\n import tkinter; print("tkinter si")\nexcept Exception as e: print("tkinter no", e)']).toString().trim();
      console.log(`ok  módulos estándar: ${mods}`);
    } else {
      const npm = execFileSync('cmd.exe', ['/c', path.join(paths.current(rt), 'npm.cmd'), '--version']).toString().trim();
      console.log(`ok  npm ${npm}`);
    }
    console.log('    instaladas:', manager.listInstalled(rt).map((i) => `${i.version} (${Math.round(i.sizeBytes / 1048576)} MB)`).join(', '));
    await manager.uninstall(rt, picks[1].version);
    assert.equal(manager.getCurrent(rt), null, 'al desinstalar la global, el enlace debe eliminarse');
    assert(fs.existsSync(path.join(paths.version(rt, picks[0].version), p.exe)), 'la otra versión debe seguir intacta');
    manager.setGlobal(rt, picks[0].version);
    console.log(`ok  desinstalar ${picks[1].version} y volver a ${picks[0].version}`);
  }
  console.log('\nTodo correcto. Carpeta de prueba:', root);
})().catch((e) => {
  console.error('FALLO:', e);
  process.exit(1);
});
