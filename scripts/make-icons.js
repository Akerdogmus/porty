'use strict';
// Uygulama simgesini (build/icon.png, 512x512) Electron ile SVG'den üretir.
// Kullanım: npm run icons

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 20 20"><rect width="20" height="20" rx="5" fill="#B7F04A"/><path d="M6.5 15V5.5h4a2.9 2.9 0 010 5.8h-4" fill="none" stroke="#0F1317" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,' + encodeURIComponent(`<style>html,body{margin:0;background:transparent}</style>${SVG}`));
  await new Promise((r) => setTimeout(r, 400));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
  const out = path.join(__dirname, '..', 'build');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icon.png'), img.toPNG());
  console.log('Simge yazıldı:', path.join(out, 'icon.png'));
  app.quit();
});
