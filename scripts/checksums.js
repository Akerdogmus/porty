'use strict';
// Yayın dosyalarının SHA-256 özetlerini dist/SHA256SUMS.txt içine yazar.
// İndiren kişi dosyanın değiştirilmediğini bu özetle doğrulayabilir (imzanın yerini tutmaz, ama bütünlüğü kanıtlar).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const dist = path.join(__dirname, '..', 'dist');
const files = fs.readdirSync(dist).filter((f) => /\.(exe|AppImage|deb)$/i.test(f) && !/__uninstaller/i.test(f)).sort();
if (!files.length) { console.error('dist içinde yayın dosyası yok'); process.exit(1); }
const lines = files.map((f) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, f))).digest('hex')}  ${f}`);
fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
