'use strict';
// Solo desarrollo: con HEXABOA_SHOTS=<carpeta> recorre las vistas y guarda una captura de cada una.
// HEXABOA_SHOT_JS permite ejecutar un script en la ventana antes de capturar (para probar flujos).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

module.exports = (win, dir) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const logs = [];
  win.webContents.on('console-message', (e) => logs.push(e.message));
  win.webContents.once('did-finish-load', async () => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const steps = (process.env.HEXABOA_SHOT_VIEWS || 'home,node,python,projects,system').split(',');
      await wait(3000);
      if (process.env.HEXABOA_SHOT_JS) {
        logs.push(`script: ${JSON.stringify(await win.webContents.executeJavaScript(process.env.HEXABOA_SHOT_JS))}`);
      }
      for (const view of steps) {
        await win.webContents.executeJavaScript(`window.__go(${JSON.stringify(view)})`);
        await wait(Number(process.env.HEXABOA_SHOT_WAIT) || 3000);
        fs.writeFileSync(path.join(dir, `${view}.png`), (await win.webContents.capturePage()).toPNG());
      }
      logs.push(...(await win.webContents.executeJavaScript('window.__errors || []')));
    } catch (e) {
      logs.push(`devshots: ${e.message}`);
    }
    fs.writeFileSync(path.join(dir, 'log.json'), JSON.stringify(logs, null, 2));
    app.exit(0);
  });
};
