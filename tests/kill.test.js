'use strict';
// Sonlandırma: kimlik doğrulaması ile sonlandırma aynı adımda; yönetici izni yalnızca tek işlem için.
const test = require('node:test');
const assert = require('node:assert/strict');
const { killProcess, winKillScript, winElevateScript, linuxElevateArgs, linuxStartTicks, EXIT } = require('../src/main/actions');
const { parseCommand } = require('../src/main/cmdparse');

const STARTED = '2026-11-13T08:30:00.1234567Z';
const proc = { name: 'node.exe', started: STARTED };
const decode = (b64) => Buffer.from(b64, 'base64').toString('utf16le');

test('Windows betiği: önce başlangıç zamanını doğrular, sonra aynı süreçte sonlandırır', () => {
  const s = winKillScript(4321, STARTED);
  const check = s.indexOf(`if ($c -ne '${STARTED}') { exit ${EXIT.CHANGED} }`);
  const kill = s.indexOf('/PID 4321 /T /F');
  assert.ok(check > 0 && kill > check, 'doğrulama sonlandırmadan önce gelir');
  assert.match(s, /ProcessId=4321/);
  assert.match(s, /System32\\taskkill\.exe' \/PID/, 'taskkill mutlak yolla çağrılır');
});

test('Windows betiğine yalnızca doğrulanmış değerler gömülür', () => {
  assert.throws(() => winKillScript('4321; calc', STARTED));
  assert.throws(() => winKillScript(4, STARTED), 'sistem PID\'leri reddedilir');
  assert.throws(() => winKillScript(4321, "x'; Start-Process calc; '"));
  assert.throws(() => winKillScript(4321, '2026-11-13 08:30'));
  assert.doesNotThrow(() => winKillScript(4321, ''));
});

test('yükseltme betiği yalnızca System32 PowerShell\'ini ve kodlanmış iç betiği çalıştırır', () => {
  const inner = winKillScript(4321, STARTED);
  const outer = winElevateScript(inner);
  assert.match(outer, /-Verb RunAs/);
  assert.match(outer, /System32\\WindowsPowerShell\\v1\.0\\powershell\.exe'/);
  const b64 = /'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(outer)[1];
  assert.equal(decode(b64), inner);
});

test('yetki yetmezse yönetici izni önerilir; Porty kendini yükseltmez', async () => {
  if (process.platform !== 'win32') return;
  const calls = [];
  const res = await killProcess({ pid: 4321, expected: proc, current: proc, runImpl: async (f, a, t) => { calls.push({ f, a, t }); return EXIT.DENIED; } });
  assert.deepEqual({ ok: res.ok, needsAdmin: res.needsAdmin }, { ok: false, needsAdmin: true });
  assert.ok(!decode(calls[0].a[3]).includes('RunAs'), 'ilk deneme yükseltmesiz');

  const el = await killProcess({ pid: 4321, expected: proc, current: proc, elevate: true, runImpl: async (f, a) => { calls.push({ f, a }); return EXIT.OK; } });
  assert.equal(el.ok, true);
  assert.ok(decode(calls[1].a[3]).includes('-Verb RunAs'));
  assert.match(calls[1].f, /System32/);
});

test('sonlandırma sonuçları anlaşılır hatalara çevrilir', async () => {
  if (process.platform !== 'win32') return;
  const run = (code, elevate) => killProcess({ pid: 4321, expected: proc, current: proc, elevate, runImpl: async () => code });
  assert.match((await run(EXIT.CHANGED)).error, /değişmiş/);
  assert.match((await run(EXIT.GONE)).error, /çalışmıyor/);
  assert.match((await run(EXIT.UAC, true)).error, /izni verilmedi/);
  const denied = await run(EXIT.DENIED, true);
  assert.equal(denied.needsAdmin, undefined, 'yükseltilmiş deneme yeniden yükseltme önermez');
});

test('JS tarafındaki ön denetim: ad ya da başlangıç zamanı değiştiyse hiç çalıştırılmaz', async () => {
  let ran = false;
  const run = async () => { ran = true; return 0; };
  assert.equal((await killProcess({ pid: 4321, expected: proc, current: { ...proc, started: '2026-11-13T09:00:00.0000000Z' }, runImpl: run })).ok, false);
  assert.equal((await killProcess({ pid: 4321, expected: proc, current: { ...proc, name: 'evil.exe' }, runImpl: run })).ok, false);
  assert.equal((await killProcess({ pid: 4321, expected: proc, current: null, runImpl: run })).ok, false);
  assert.equal((await killProcess({ pid: 4, expected: proc, current: proc, runImpl: run })).ok, false);
  assert.equal(ran, false);
});

test('Linux: yükseltilmiş kabukta kimlik yeniden denetlenir, yalnızca sayılar gömülür', () => {
  const args = linuxElevateArgs(4321, '987654');
  assert.deepEqual(args.slice(0, 2), ['/bin/sh', '-c']);
  assert.ok(args[2].indexOf('"987654"') < args[2].indexOf('kill -TERM 4321'));
  assert.throws(() => linuxElevateArgs(4321, '1; rm -rf /'));
  assert.throws(() => linuxElevateArgs('4321; id', '1'));
  assert.throws(() => linuxElevateArgs(1, '1'));
  // süreç adında boşluk ve parantez olsa da 22. alan doğru okunur
  const stat = '4321 (my (weird) app) S 1 4321 4321 0 -1 4194304 100 0 0 0 1 2 0 0 20 0 1 0 987654 1000 200';
  assert.equal(linuxStartTicks(4321, () => stat), '987654');
  assert.equal(linuxStartTicks(4321, () => { throw new Error('yok'); }), null);
});

test('rastgele görünen uzun değerler maskelenir, yollar ve sürüm adları kalır', () => {
  const raw = (c, n = 'app.exe') => parseCommand(c, n).raw;
  assert.ok(!raw('app --db-key 9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c').includes('9f8a7b'));
  assert.ok(!raw('app run Zx81Qw92Lm03Np47Rt56Yb65Ku74').includes('Zx81Qw'));
  assert.ok(!raw('app --client-secret abc').includes(' abc'));
  assert.ok(!raw('curl -H Authorization: Bearer abcdefgh1234 http://x', 'curl.exe').includes('abcdefgh1234'));
  const keep = [
    'node C:\\Users\\dev\\projects\\shop-api\\server.js --port 3000',
    'java -jar app-1.2.3-SNAPSHOT-with-dependencies.jar',
    'python -m uvicorn app.main:app --host 0.0.0.0 --port 8000',
    'app --id 550e8400-e29b-41d4-a716-446655440000',
    'docker run --name my-long-container-name-for-testing-01 img',
    'code --user-data-dir=C:\\Users\\dev\\AppData\\Roaming\\Code'
  ];
  for (const c of keep) assert.equal(raw(c), c);
});
