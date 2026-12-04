'use strict';
// Genera assets/icon.png y assets/icon.ico a partir de assets/logo.svg.
// Uso: npm run icon   (se ejecuta con Electron para rasterizar el SVG sin dependencias extra)
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const assets = path.join(__dirname, '..', 'assets');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    const svg = fs.readFileSync(path.join(assets, 'logo.svg'), 'utf8');
    const win = new BrowserWindow({
      width: 512, height: 512, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true },
    });
    const html = `<body style="margin:0;background:transparent;overflow:hidden">${svg.replace('<svg ', '<svg width="512" height="512" style="display:block" ')}</body>`;
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await new Promise((r) => setTimeout(r, 500));
    const shot = await win.webContents.capturePage();
    const pngs = SIZES.map((s) => shot.resize({ width: s, height: s, quality: 'best' }).toPNG());

    fs.writeFileSync(path.join(assets, 'icon.png'), shot.resize({ width: 512, height: 512, quality: 'best' }).toPNG());

    // ICO con entradas PNG (formato admitido desde Windows Vista)
    const header = Buffer.alloc(6);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(SIZES.length, 4);
    const dir = Buffer.alloc(16 * SIZES.length);
    let offset = header.length + dir.length;
    SIZES.forEach((s, i) => {
      const o = i * 16;
      dir.writeUInt8(s === 256 ? 0 : s, o);
      dir.writeUInt8(s === 256 ? 0 : s, o + 1);
      dir.writeUInt16LE(1, o + 4);
      dir.writeUInt16LE(32, o + 6);
      dir.writeUInt32LE(pngs[i].length, o + 8);
      dir.writeUInt32LE(offset, o + 12);
      offset += pngs[i].length;
    });
    fs.writeFileSync(path.join(assets, 'icon.ico'), Buffer.concat([header, dir, ...pngs]));
    console.log('Icono generado:', SIZES.join(', '));
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  }
  app.exit(process.exitCode || 0);
});
