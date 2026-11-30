'use strict';

const os = require('node:os');

/** Bu makinenin tüm arayüz adreslerini döndürür (yerel/dış bağlantı ayrımı için). */
function localAddresses() {
  const set = new Set(['127.0.0.1', '::1', '0.0.0.0', '::']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) set.add(String(i.address).replace(/%.*$/, ''));
  }
  return set;
}

/** Kurulu sürümde örnek veri modu kapalıdır. */
function isPackaged() {
  try { const e = require('electron'); return !!(e && e.app && e.app.isPackaged); } catch { return false; }
}

async function scan() {
  // Tanıtım/ekran görüntüsü için: PORTY_DEMO=<json> verilirse gerçek tarama yerine o dosyadaki örnek tarama kullanılır.
  if (process.env.PORTY_DEMO && !isPackaged()) {
    const demo = JSON.parse(require('node:fs').readFileSync(process.env.PORTY_DEMO, 'utf8'));
    demo.scannedAt = Date.now();
    return demo;
  }
  let raw;
  if (process.platform === 'win32') raw = await require('./windows').scanWindows();
  else if (process.platform === 'linux') raw = await require('./linux').scanLinux();
  else throw new Error('Desteklenmeyen platform: ' + process.platform);
  raw.localAddrs = [...localAddresses()];
  raw.scannedAt = Date.now();
  return raw;
}

module.exports = { scan, localAddresses };
