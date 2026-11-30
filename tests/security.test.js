'use strict';
// Güvenlik incelemesinde bulunan açıkların geri gelmemesi için testler.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseCommand } = require('../src/main/cmdparse');
const { isProtected, analyze } = require('../src/main/analyze');
const { Store } = require('../src/main/store');
const { MODEL_RE } = require('../src/main/localllm');
const { buildContext } = require('../src/main/assistant');
const { safeLocalUrl } = require('../src/main/actions');

const raw = (cmd, name) => parseCommand(cmd, name).raw;

test('komut satırındaki parolalar ve tokenlar maskelenir', () => {
  const cases = [
    ['mysql -u root -pHunter2', 'mysql.exe', 'Hunter2'],
    ['mysql -u root -p Hunter2 db', 'mysql.exe', 'Hunter2'],
    ['redis-cli -a S3cretPass ping', 'redis-cli.exe', 'S3cretPass'],
    ['docker run -e POSTGRES_PASSWORD=hunter2 postgres', 'docker.exe', 'hunter2'],
    ['node server.js DB_PASSWORD=hunter2', 'node.exe', 'hunter2'],
    ['curl -H "Authorization: Bearer abc.def.ghi" https://api.x.io/v1', 'curl.exe', 'abc.def.ghi'],
    ['curl "https://api.x.io/v1?api_key=KEY123&token=T456"', 'curl.exe', 'KEY123'],
    ['curl "https://api.x.io/v1?api_key=KEY123&token=T456"', 'curl.exe', 'T456'],
    ['curl -u admin:hunter2 http://x', 'curl.exe', 'hunter2'],
    ['app --url=https://h/cb?access_token=AAAbbbCCC', 'app.exe', 'AAAbbbCCC'],
    ['app --connection-string "Server=db;User Id=sa;Password=Hunter2;"', 'app.exe', 'Hunter2'],
    ['app --key sk_live_abcdefghijklmnop', 'app.exe', 'sk_live_abcdefghijklmnop'],
    ['app run glpat-abcdefghijklmnopqrst', 'app.exe', 'glpat-abcdefghijklmnopqrst'],
    ['app run github_pat_abcdefghijklmnopqrstuv', 'app.exe', 'github_pat_abcdefghijklmnopqrstuv'],
    ['psql postgres://u:p@ss@db:5432/x', 'psql.exe', 'p@ss'],
    ['app --password hunter2', 'app.exe', 'hunter2'],
    ['app --token=abc123', 'app.exe', 'abc123']
  ];
  for (const [cmd, name, secret] of cases) {
    const out = raw(cmd, name);
    assert.ok(!out.includes(secret), `${cmd} -> ${out}`);
    assert.ok(out.includes('••••'), `${cmd} -> ${out}`);
  }
});

test('gizli olmayan parametreler olduğu gibi kalır', () => {
  assert.equal(raw('node x.js --port 3000 --host 0.0.0.0', 'node.exe'), 'node x.js --port 3000 --host 0.0.0.0');
  assert.equal(raw('docker run -p 5432:5432 postgres', 'docker.exe'), 'docker run -p 5432:5432 postgres');
  assert.equal(raw('curl https://example.com/a?page=2&sort=asc', 'curl.exe'), 'curl https://example.com/a?page=2&sort=asc');
});

test('bulut sağlayıcıya ham komut satırı gönderilmez', () => {
  const m = analyze({
    platform: 'win32', isAdmin: false, hostname: 'T', osLabel: 'T', scannedAt: 1, localAddrs: ['127.0.0.1'], excludedRanges: [],
    processes: { 10: { pid: 10, ppid: 1, name: 'node.exe', path: null, cmd: 'node srv.js --port 3000 OZEL_ARGUMAN', started: 'x', user: null, services: [] } },
    sockets: [{ proto: 'tcp', state: 'Listen', localAddr: '127.0.0.1', localPort: 3000, remoteAddr: '0.0.0.0', remotePort: 0, pid: 10 }]
  });
  const id = m.ports[0].id;
  assert.ok(buildContext(m, id, { includeCmd: true }).includes('OZEL_ARGUMAN'));
  assert.ok(!buildContext(m, id, { includeCmd: false }).includes('OZEL_ARGUMAN'));
});

test('sistem süreci adı taşıyan ama Windows klasöründe olmayan süreç korunmaz', () => {
  const win = process.env.SystemRoot || 'C:\\Windows';
  assert.equal(isProtected({ pid: 900, name: 'svchost.exe', path: path.win32.join(win, 'System32', 'svchost.exe') }, 'win32'), true);
  assert.equal(isProtected({ pid: 900, name: 'svchost.exe', path: null }, 'win32'), true, 'yolu okunamayan gerçek sistem süreci korunur');
  assert.equal(isProtected({ pid: 900, name: 'svchost.exe', path: 'C:\\Users\\x\\Downloads\\svchost.exe' }, 'win32'), false);
  assert.equal(isProtected({ pid: 900, name: 'lsass.exe', path: 'C:\\WindowsFake\\lsass.exe' }, 'win32'), false);
  assert.equal(isProtected({ pid: 4, name: 'System', path: null }, 'win32'), true);
});

test('model adı yalnızca resmi kitaplık biçiminde olabilir', () => {
  assert.ok(MODEL_RE.test('gemma3n:e2b'));
  assert.ok(MODEL_RE.test('qwen2.5:3b'));
  assert.ok(!MODEL_RE.test('evil.example/x/y:tag'));
  assert.ok(!MODEL_RE.test('../x'));
  assert.ok(!MODEL_RE.test('a b'));
  assert.ok(!MODEL_RE.test('<img>'));
});

test('ayar dosyasındaki bozuk ya da kötü niyetli değerler varsayılana döner', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'porty-test-'));
  const file = path.join(dir, 'porty-data.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 4,
    settings: { intervalSec: "<meta http-equiv=refresh content='0;url=file://evil/renderer/x.html'>", idleMinutes: 'x', probeHttp: 'evet', extra: 1 },
    reservations: { 3000: 'web', 99999: 'büyük', abc: 'x', 4000: { a: 1 }, 5000: '<b>x</b>'.repeat(30), __proto__: 'x' },
    assistant: { provider: 'anthropic', model: '<script>', localModel: 'evil.example/x:y', keyEnc: '<x>', ollamaUrl: 'http://evil' },
    tracker: { seen: 'x' }
  }));
  try {
    const s = new Store(file);
    const st = s.getSettings();
    assert.deepEqual(st, { idleMinutes: 60, intervalSec: 15, probeHttp: true, notify: 'exposed' });
    const res = s.getReservations();
    assert.deepEqual(Object.keys(res).sort(), ['3000', '5000']);
    assert.equal(res[5000].length, 60);
    const a = s.getAssistant();
    assert.equal(a.model, 'claude-haiku-5-5');
    assert.equal(a.localModel, 'gemma3n:e2b');
    assert.equal(a.keyEnc, '');
    assert.equal(a.provider, 'local', 'anahtarsız bulut seçimi yerel modele döner');
    assert.equal(a.ollamaUrl, undefined);
    assert.deepEqual(s.data.tracker, { seen: {} });
    // sayı olmayan ayar yaması yok sayılır
    assert.equal(s.setSettings({ intervalSec: '5' }).intervalSec, 15);
    assert.equal(s.setSettings({ intervalSec: 1 }).intervalSec, 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tarayıcıda yalnızca yerel adresler açılır', () => {
  assert.ok(safeLocalUrl('http://localhost:8000/docs'));
  assert.ok(safeLocalUrl('https://127.0.0.1:8443/'));
  assert.equal(safeLocalUrl('http://example.com:80/'), null);
  assert.equal(safeLocalUrl('http://localhost.evil.com:80/'), null);
  assert.equal(safeLocalUrl('file:///C:/x'), null);
  assert.equal(safeLocalUrl('http://localhost:8000@evil.com/'), null);
  assert.equal(safeLocalUrl('javascript:alert(1)'), null);
});
