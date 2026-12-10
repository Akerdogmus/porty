'use strict';
// Depoya gizli bilgi girmesini engelleyen denetim: `npm run check:secrets` (CI'da her gönderimde çalışır).
// Git'in izlediği metin dosyalarında bilinen anahtar/token biçimlerini ve gizli dosya adlarını arar.
// Bulunan değer asla yazdırılmaz; yalnızca kural adı, dosya ve satır numarası gösterilir.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const RULES = [
  ['anthropic-key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['slack-token', /\bxox[abeprs]-[0-9A-Za-z-]{20,}\b/],
  ['stripe-key', /\b[sr]k_live_[0-9A-Za-z]{20,}\b/],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['private-key-block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/],
  ['assigned-secret', /\b(?:api[_-]?key|secret|token|passw(?:or)?d|client[_-]?secret|access[_-]?key)\b["']?\s*[:=]\s*["'][^"'\s${}]{16,}["']/i]
];
// Adı gereği depoda bulunmaması gereken dosyalar
const BAD_NAME = /(^|\/)(\.env(\..+)?|\.npmrc|id_rsa[^/]*|id_ed25519[^/]*|porty-data\.json)$|\.(pem|key|pfx|p12|jks)$/i;
const OK_NAME = /(^|\/)\.env\.example$/i;

function scanText(text) {
  const hits = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].length > 4000) continue;
    for (const [name, rx] of RULES) if (rx.test(lines[i])) hits.push({ rule: name, line: i + 1 });
  }
  return hits;
}

function main() {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  const problems = [];
  for (const f of files) {
    if (BAD_NAME.test(f) && !OK_NAME.test(f)) problems.push(`${f}: bu adla bir dosya depoda bulunmamalı`);
    let buf;
    try { buf = fs.readFileSync(f); } catch { continue; }
    if (buf.subarray(0, 8000).includes(0)) continue; // ikili dosya
    for (const h of scanText(buf.toString('utf8'))) problems.push(`${f}:${h.line}: ${h.rule}`);
  }
  if (problems.length) {
    console.error('Gizli bilgi denetimi BAŞARISIZ:\n  ' + problems.join('\n  '));
    console.error('\nGerçek bir anahtar sızdıysa önce anahtarı iptal et, sonra dosyadan ve geçmişten çıkar.');
    process.exit(1);
  }
  console.log(`Gizli bilgi denetimi temiz (${files.length} dosya).`);
}

if (require.main === module) main();
module.exports = { scanText, BAD_NAME, OK_NAME, RULES };
