'use strict';
// Tanıtım videosunu üretir:  npx electron promo/render.js [--frames-only=<sn,sn,...>]
// promo.html ekran dışı bir pencerede kare kare ileri sarılır, kareler encoder.html içinde MP4'e kodlanır.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const W = 1920, H = 1080, FPS = 30, SECONDS = 29.6;
// İsteğe bağlı: --out=<dosya> --bitrate=<bit/sn> --audio-bitrate=<bit/sn>  (ör. 10 MB altı kopya için --bitrate=2200000)
const argOf = (name) => { const a = process.argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : ''; };
const OUT = argOf('out') ? path.resolve(argOf('out')) : path.join(__dirname, 'porty-tanitim.mp4');
const BITRATE = Number(argOf('bitrate')) || 9_000_000;
const AUDIO_BITRATE = Number(argOf('audio-bitrate')) || 192000;
const stillArg = process.argv.find((a) => a.startsWith('--stills='));

app.commandLine.appendSwitch('force-device-scale-factor', '1'); // ekran ölçeği ne olursa olsun 1 CSS px = 1 video pikseli
app.disableHardwareAcceleration(); // ekran dışı işleme: yazılımla, kararlı kareler
app.whenReady().then(async () => {
  try {
    const page = new BrowserWindow({ width: W, height: H, show: false, useContentSize: true, webPreferences: { offscreen: true } });
    page.webContents.setFrameRate(60);
    await page.loadFile(path.join(__dirname, 'promo.html'));
    const n = await page.webContents.executeJavaScript('prep()');
    console.log('animasyon sayısı', n);
    const grab = async (ms) => {
      await page.webContents.executeJavaScript(`seek(${ms})`);
      let img = await page.webContents.capturePage();
      const s = img.getSize();
      if (s.width !== W || s.height !== H) img = img.resize({ width: W, height: H, quality: 'best' });
      return img;
    };

    if (stillArg) { // hızlı kontrol: belirli saniyelerin PNG'leri
      const dir = path.join(__dirname, 'stills');
      fs.mkdirSync(dir, { recursive: true });
      for (const sec of stillArg.slice(9).split(',')) fs.writeFileSync(path.join(dir, `t${sec}.png`), (await grab(Number(sec) * 1000)).toPNG());
      console.log('STILLS_OK');
      return app.quit();
    }

    const enc = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, backgroundThrottling: false } });
    await enc.loadFile(path.join(__dirname, 'encoder.html'));
    const ack = () => new Promise((res, rej) => ipcMain.once('ack', (_e, m) => (m && m.error ? rej(new Error(m.error)) : res(m))));
    let p = ack();
    enc.webContents.send('init', { width: W, height: H, fps: FPS, bitrate: BITRATE, audioBitrate: AUDIO_BITRATE, seconds: SECONDS, music: !process.argv.includes('--no-music') });
    const ini = await p; console.log('kodlayıcı', ini.codec, ini.audioCodec);

    const total = Math.round(SECONDS * FPS);
    for (let i = 0; i < total; i++) {
      const img = await grab((i * 1000) / FPS);
      p = ack();
      enc.webContents.send('frame', { i, buf: img.toBitmap() });
      await p;
      if (i % 90 === 0) console.log(`kare ${i}/${total}`);
    }
    p = ack();
    enc.webContents.send('finish', OUT);
    const done = await p;
    console.log('RENDER_OK', OUT, done.bytes, JSON.stringify(done.audio));
  } catch (e) {
    console.error('RENDER_FAIL', e);
    process.exitCode = 1;
  }
  app.quit();
});
