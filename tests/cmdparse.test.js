'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCommand, tokenize, MASK } = require('../src/main/cmdparse');
const { groupOf } = require('../src/main/group');
const { analyze } = require('../src/main/analyze');
const { chat, buildContext, sanitizeMessages, isOnTopic, OFF_TOPIC_REPLY } = require('../src/main/assistant');
const { Store } = require('../src/main/store');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('tokenize: tırnaklı Windows yollarını böler', () => {
  assert.deepEqual(tokenize('"C:\\Program Files\\nodejs\\node.exe" server.js --port 3000'), ['C:\\Program Files\\nodejs\\node.exe', 'server.js', '--port', '3000']);
});

test('node komutu: dosya, klasör, port ve sade özet', () => {
  const c = parseCommand('"C:\\Program Files\\nodejs\\node.exe" C:\\proj\\api\\server.js --port 3000', 'node.exe');
  assert.equal(c.program, 'node');
  assert.equal(c.script, 'C:\\proj\\api\\server.js');
  assert.equal(c.scriptDir, 'C:\\proj\\api');
  assert.match(c.summary, /server\.js/);
  assert.match(c.summary, /3000 portunda/);
  const port = c.params.find((p) => p.key === 'port');
  assert.equal(port.value, '3000');
  assert.equal(port.note, 'Dinlenecek port');
});

test('gizli değerler maskelenir (ham komutta da)', () => {
  const c = parseCommand('node app.js --api-key=abc123 --token sekret --db postgres://u:pw@localhost/x', 'node');
  assert.ok(!c.raw.includes('abc123'));
  assert.ok(!c.raw.includes('sekret'));
  assert.ok(!c.raw.includes(':pw@'));
  assert.ok(c.raw.includes(MASK));
  assert.equal(c.params.find((p) => p.key === 'api-key').value, MASK);
});

test('Chromium/Electron gürültüsü gizlenir, rol okunur', () => {
  const c = parseCommand('"C:\\Users\\k\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe" --type=utility --field-trial-handle=1832,i,123 --lang=tr --mojo-platform-channel-handle=999', 'Code.exe');
  assert.equal(c.role, 'Yardımcı süreç');
  assert.ok(c.hidden >= 2);
  assert.ok(c.params.every((p) => p.key === 'type'));
});

test('svchost: hizmet kabı özeti', () => {
  const c = parseCommand('C:\\Windows\\system32\\svchost.exe -k netsvcs -p -s Dnscache', 'svchost.exe', [{ name: 'Dnscache', display: 'DNS İstemcisi' }]);
  assert.match(c.summary, /paylaşımlı hizmet kabı/);
  assert.match(c.summary, /netsvcs/);
  assert.match(c.summary, /DNS İstemcisi/);
});

test('komut satırı yoksa çökmez', () => {
  const c = parseCommand(null, 'x.exe');
  assert.equal(c.raw, '');
  assert.deepEqual(c.params, []);
});

const P = (o) => ({ pid: 1000, ppid: 0, name: 'x.exe', path: '', cmd: '', ...o });

test('gruplama: VS Code, sistem, geliştirme, veritabanı, docker', () => {
  const code = P({ pid: 10, name: 'Code.exe', path: 'C:\\Users\\k\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe' });
  const extHost = P({ pid: 11, ppid: 10, name: 'node.exe', path: 'C:\\n\\node.exe', cmd: 'node ext.js' });
  const termSrv = P({ pid: 12, ppid: 13, name: 'node.exe' });
  const shell = P({ pid: 13, ppid: 10, name: 'pwsh.exe' });
  const procs = { 10: code, 11: extHost, 12: termSrv, 13: shell };
  assert.equal(groupOf(code, { cat: 'Araç' }, procs, false), 'vscode');
  assert.equal(groupOf(extHost, { cat: 'Uygulama' }, procs, false), 'vscode');
  assert.equal(groupOf(termSrv, { cat: 'Web' }, procs, false), 'dev', 'terminalden başlatılan sunucu VS Code sayılmaz');
  assert.equal(groupOf(P({ name: 'svchost.exe' }), { cat: 'Sistem' }, {}, true), 'system');
  assert.equal(groupOf(P({ name: 'postgres.exe' }), { cat: 'Veritabanı' }, {}, false), 'db');
  assert.equal(groupOf(P({ name: 'com.docker.backend.exe' }), { cat: 'Konteyner' }, {}, false), 'container');
  assert.equal(groupOf(P({ name: 'Spotify.exe', path: 'C:\\Users\\k\\Spotify.exe' }), { cat: 'Uygulama' }, {}, false), 'app');
});

test('analyze: port satırlarında grup ve çözümlenmiş komut var', () => {
  const raw = {
    platform: 'win32', isAdmin: false, hostname: 'h', osLabel: 'Win', localAddrs: [],
    processes: { 5: { pid: 5, ppid: 0, name: 'node.exe', path: 'C:\\n\\node.exe', cmd: 'node C:\\p\\s.js --token=zzz', started: 't', user: 'u' } },
    sockets: [{ proto: 'tcp', state: 'Listen', localAddr: '127.0.0.1', localPort: 3000, remoteAddr: '0.0.0.0', remotePort: 0, pid: 5 }]
  };
  const m = analyze(raw);
  const r = m.ports[0];
  assert.equal(r.group, 'dev');
  assert.equal(r.groupLabel, 'Geliştirme');
  assert.ok(!r.process.cmd.includes('zzz'), 'arayüze giden komut maskeli');
  assert.equal(m.meta.groups.find((g) => g.id === 'dev').count, 1);
});

test('asistan: ileti temizliği ve bağlam', () => {
  const msgs = sanitizeMessages([{ role: 'assistant', content: 'x' }, { role: 'user', content: 'a' }, { role: 'sistem', content: 'y' }, { role: 'assistant', content: 'b' }]);
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant']);
  const ctx = buildContext({ meta: { counts: { listening: 1, connections: 0 }, osLabel: 'Win', isAdmin: false }, ports: [{ id: 'a', port: 80, proto: 'TCP', app: 'nginx', group: 'dev', kind: 'Nginx', bind: '0.0.0.0', exposed: true, conns: 0, idle: false, binds: ['0.0.0.0'], protected: false, process: { cmd: 'nginx', path: 'p', parent: null }, incoming: [], outgoing: [] }] }, 'a');
  assert.match(ctx, /KULLANICININ BAKTIĞI PORT/);
  assert.match(ctx, /AĞA-AÇIK/);
});

test('asistan: Anthropic isteği doğru biçimde, anahtar yoksa reddeder', async () => {
  await assert.rejects(chat({ cfg: { provider: 'anthropic', model: 'm' }, apiKey: '', messages: [{ role: 'user', content: '3000 portu nedir?' }], context: '' }), /API anahtarı/);
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'merhaba' }] }) }; };
  const text = await chat({ cfg: { provider: 'anthropic', model: 'claude-haiku-5-5' }, apiKey: 'k', messages: [{ role: 'user', content: '3000 portu nedir?' }], context: 'CTX', fetchImpl });
  assert.equal(text, 'merhaba');
  assert.equal(seen.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(seen.init.headers['x-api-key'], 'k');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, 'claude-haiku-5-5');
  assert.match(body.system, /Yalnızca şu konularda/);
  assert.match(body.system, /<tarama_verisi>\nCTX/);
});

test('asistan: HTTP hataları anlaşılır mesaja çevrilir', async () => {
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'bad' } }) });
  await assert.rejects(chat({ cfg: { provider: 'anthropic', model: 'm' }, apiKey: 'k', messages: [{ role: 'user', content: '3000 portu nedir?' }], context: '', fetchImpl }), /anahtarı geçersiz/);
});

test('asistan: konu koruması — port soruları geçer, alakasızlar model çağrılmadan reddedilir', async () => {
  const u = (t) => [{ role: 'user', content: t }];
  assert.ok(isOnTopic(u('3000 portunu hangi süreç kullanıyor?')));
  assert.ok(isOnTopic(u('Windows’ta bir portu nasıl kapatırım')));
  assert.ok(isOnTopic(u(':8080 ne?')));
  assert.ok(!isOnTopic(u('Bana bir pasta tarifi ver')));
  assert.ok(!isOnTopic(u('Python ile fibonacci yaz')));
  // kısa takip sorusu, sohbet konudayken geçer
  const conv = [{ role: 'user', content: '3000 portu kim?' }, { role: 'assistant', content: 'node' }, { role: 'user', content: 'peki neden?' }];
  assert.ok(isOnTopic(conv));
  // sohbet konudayken bile kısa ama alakasız istek geçmemeli
  assert.ok(!isOnTopic([...conv, { role: 'assistant', content: 'x' }, { role: 'user', content: 'Bana bir pasta tarifi ver' }]));
  assert.ok(isOnTopic([...conv, { role: 'assistant', content: 'x' }, { role: 'user', content: 'Linux’ta nasıl?' }]));
  let called = false;
  const localImpl = { RECOMMENDED: 'm', chat: async () => { called = true; return 'x'; } };
  const out = await chat({ cfg: { provider: 'local' }, messages: u('Bana bir pasta tarifi ver'), context: '', localImpl });
  assert.equal(out, OFF_TOPIC_REPLY);
  assert.equal(called, false, 'konu dışı soruda model çağrılmamalı');
});

test('asistan: yerel sağlayıcı akış ve model adını iletir', async () => {
  let seen;
  const localImpl = { RECOMMENDED: 'qwen2.5:3b', chat: async (o) => { seen = o; o.onDelta('mer'); o.onDelta('haba'); return 'merhaba'; } };
  const parts = [];
  const text = await chat({ cfg: { provider: 'local', localModel: 'qwen2.5:3b' }, messages: [{ role: 'user', content: '3000 portu?' }], context: 'CTX', localImpl, onDelta: (t) => parts.push(t) });
  assert.equal(text, 'merhaba');
  assert.equal(seen.model, 'qwen2.5:3b');
  assert.match(seen.messages[seen.messages.length - 1].content, /<tarama_verisi>\nCTX\n<\/tarama_verisi>\n\nSoru: 3000 portu\?/, 'veri son kullanıcı mesajına eklenir');
  assert.doesNotMatch(seen.system, /tarama_verisi>\nCTX/, 'sistem istemine eklenmez');
  assert.deepEqual(parts, ['mer', 'haba']);
});

test('asistan: bağlam sınırı ve önem sırası', () => {
  const ports = [];
  for (let i = 0; i < 300; i++) ports.push({ id: 'x' + i, port: 1000 + i, proto: 'TCP', app: 'sys.exe', group: 'system', kind: 'Windows hizmeti', bind: '0.0.0.0', exposed: false, conns: 0, idle: false });
  ports.push({ id: 'dev', port: 3000, proto: 'TCP', app: 'node.exe', group: 'dev', kind: 'Node.js', bind: '0.0.0.0', exposed: true, conns: 2, idle: false });
  const ctx = buildContext({ meta: { counts: { listening: 301, connections: 2 }, osLabel: 'Win', isAdmin: false }, ports }, '', { maxChars: 2000 });
  assert.ok(ctx.length <= 2100);
  assert.match(ctx, /:3000\/TCP node\.exe/,'önemli port kısaltmada elenmemeli');
  assert.match(ctx, /liste kısaltıldı/);
});

test('store: eski 4 sn varsayılanı 15 sn\u2019ye taşınır, kullanıcı seçimi korunur', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'porty-'));
  const f = path.join(dir, 'd.json');
  fs.writeFileSync(f, JSON.stringify({ settings: { idleMinutes: 60, intervalSec: 4 } }));
  assert.equal(new Store(f).getSettings().intervalSec, 15);
  fs.writeFileSync(f, JSON.stringify({ version: 2, settings: { idleMinutes: 60, intervalSec: 5 } }));
  assert.equal(new Store(f).getSettings().intervalSec, 5);
  fs.writeFileSync(f, JSON.stringify({ version: 2, assistant: { provider: 'anthropic', keyEnc: '' } }));
  assert.equal(new Store(f).getAssistant().provider, 'local', 'anahtarsız anthropic -> yerel');
  fs.writeFileSync(f, JSON.stringify({ version: 2, assistant: { provider: 'ollama' } }));
  assert.equal(new Store(f).getAssistant().provider, 'local');
  fs.writeFileSync(f, JSON.stringify({ version: 3, assistant: { provider: 'local', localModel: 'qwen2.5:3b' } }));
  assert.equal(new Store(f).getAssistant().localModel, 'gemma3n:e2b', 'eski varsayılan model yenisine taşınır');
  fs.writeFileSync(f, JSON.stringify({ version: 3, assistant: { provider: 'local', localModel: 'gemma3:4b' } }));
  assert.equal(new Store(f).getAssistant().localModel, 'gemma3:4b', 'kullanıcının seçtiği model korunur');
  fs.rmSync(dir, { recursive: true, force: true });
});
