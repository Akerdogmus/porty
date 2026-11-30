'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { probe, classify, titleOf, samePortPath, hostFor, WebProber } = require('../src/main/webprobe');

const html = (body = '<html><head><title> Benim  Uygulamam </title></head></html>') => ({ ok: true, status: 200, type: 'text/html', server: 'vite', location: '', body });
const json = (status = 200) => ({ ok: true, status, type: 'application/json', server: 'uvicorn', location: '', body: '{}' });
const fail = (reason = 'ECONNRESET') => ({ ok: false, reason });

test('sayfa sunan port ön yüz, JSON dönen port arka uç sayılır', () => {
  assert.equal(classify(html()), 'frontend');
  assert.equal(classify(json()), 'backend');
  assert.equal(classify(json(404)), 'backend');
  assert.equal(classify({ ok: true, status: 404, type: 'text/html', body: '' }), 'backend', 'HTML hata sayfası ön yüz değildir');
  assert.equal(classify(fail()), 'none');
});

test('başlık çıkarılır ve kısaltılır', () => {
  assert.equal(titleOf('<TITLE>  A \n B </TITLE>'), 'A B');
  assert.equal(titleOf('<p>yok</p>'), '');
  assert.equal(titleOf('<title>' + 'x'.repeat(150) + '</title>').length, 80);
});

test('yönlendirme yalnızca aynı porta izlenir', () => {
  assert.equal(samePortPath('/login', 'http', 8000), '/login');
  assert.equal(samePortPath('http://localhost:8000/app?x=1', 'http', 8000), '/app?x=1');
  assert.equal(samePortPath('http://127.0.0.1:8000/', 'http', 8000), '/');
  assert.equal(samePortPath('http://localhost:9000/', 'http', 8000), null, 'başka port');
  assert.equal(samePortPath('https://example.com/', 'http', 8000), null, 'dış adres');
  assert.equal(samePortPath('//example.com/x', 'http', 8000), null, 'protokolsüz dış adres');
  assert.equal(samePortPath('https://localhost:8000/', 'http', 8000), null, 'şema değişimi');
});

test('yalnızca sürecin dinlediği yerel adres yoklanır', () => {
  assert.equal(hostFor(['0.0.0.0']), '127.0.0.1');
  assert.equal(hostFor(['::']), '127.0.0.1');
  assert.equal(hostFor(['::1']), '::1');
  assert.equal(hostFor(['192.168.1.5']), '192.168.1.5');
  assert.equal(hostFor([]), null);
});

test('ön yüz: başlık okunur, belge aranmaz', async () => {
  const calls = [];
  const r = await probe(['127.0.0.1'], 5173, async (s, h, p, path) => { calls.push(path); return html(); });
  assert.equal(r.role, 'frontend');
  assert.equal(r.title, 'Benim Uygulamam');
  assert.deepEqual(calls, ['/']);
});

test('arka uç: /docs bulunursa belgeler adresi döner', async () => {
  const r = await probe(['0.0.0.0'], 8000, async (s, h, p, path) => (path === '/docs' ? html('<title>Swagger UI</title>') : json(404)));
  assert.equal(r.role, 'backend');
  assert.equal(r.docs, '/docs');
  assert.equal(r.title, '');
});

test('aynı porta yönlendirme bir kez izlenir, dışarıya izlenmez', async () => {
  const seen = [];
  const r = await probe(['127.0.0.1'], 3000, async (s, h, p, path) => {
    seen.push(path);
    return path === '/' ? { ok: true, status: 302, type: '', server: '', location: '/login', body: '' } : html('<title>Giriş</title>');
  });
  assert.equal(r.role, 'frontend');
  assert.equal(r.path, '/login');
  assert.deepEqual(seen, ['/', '/login']);

  const hosts = [];
  const ext = await probe(['127.0.0.1'], 3000, async (s, h, p, path) => { hosts.push(h); return { ok: true, status: 302, type: '', server: '', location: 'https://example.com/', body: '' }; });
  assert.equal(ext.role, 'backend');
  assert.ok(hosts.every((h) => h === '127.0.0.1'), 'yalnızca yerel adrese istek atılır');
});

test('HTTP konuşmayan port: rol yok; düz HTTP reddedilirse HTTPS denenir', async () => {
  assert.equal((await probe(['127.0.0.1'], 5432, async () => fail('timeout'))).role, 'none');
  const r = await probe(['127.0.0.1'], 8443, async (s) => (s === 'https' ? html() : fail('ECONNRESET')));
  assert.equal(r.role, 'frontend');
  assert.equal(r.scheme, 'https');
});

test('gerçek yerel sunucu: sayfa ve API ayırt edilir', async () => {
  const mk = (handler) => new Promise((res) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => res(s)); });
  const front = await mk((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end('<title>Deneme</title>'); });
  const back = await mk((q, r) => {
    if (q.url === '/docs') { r.setHeader('content-type', 'text/html'); return r.end('<title>Docs</title>'); }
    r.statusCode = 404; r.setHeader('content-type', 'application/json'); r.end('{"detail":"Not Found"}');
  });
  try {
    const f = await probe(['127.0.0.1'], front.address().port);
    assert.equal(f.role, 'frontend');
    assert.equal(f.title, 'Deneme');
    const b = await probe(['127.0.0.1'], back.address().port);
    assert.equal(b.role, 'backend');
    assert.equal(b.docs, '/docs');
    assert.equal(b.status, 404);
  } finally { front.close(); back.close(); }
});

test('sistem, veritabanı ve UDP portları yoklanmaz', () => {
  const p = new WebProber();
  const row = (o) => ({ proto: 'TCP', protected: false, group: 'dev', port: 1, pid: 1, process: {}, ...o });
  assert.equal(p.eligible(row({})), true);
  assert.equal(p.eligible(row({ group: 'vscode' })), true);
  assert.equal(p.eligible(row({ group: 'db' })), false);
  assert.equal(p.eligible(row({ group: 'system' })), false);
  assert.equal(p.eligible(row({ protected: true })), false);
  assert.equal(p.eligible(row({ proto: 'UDP' })), false);
});
