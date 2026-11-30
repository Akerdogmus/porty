'use strict';
// Etiketler, dışa aktarma, değişiklik takibi, Docker ayrıntısı ve uzak (SSH) tarama.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Store } = require('../src/main/store');
const exporter = require('../src/main/exporter');
const changes = require('../src/main/changes');
const docker = require('../src/main/docker');
const remote = require('../src/main/remote');
const { analyze } = require('../src/main/analyze');

const tmpStore = (data) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'porty-feat-'));
  const file = path.join(dir, 'porty-data.json');
  if (data) fs.writeFileSync(file, JSON.stringify(data));
  return { store: new Store(file), dir };
};
const row = (o) => ({ id: `tcp:${o.port}:1`, port: 1, proto: 'TCP', app: 'node.exe', kind: 'Node.js uygulaması', group: 'dev', groupLabel: 'Geliştirme', conns: 0, idle: false, binds: ['127.0.0.1'], exposure: 'local', exposed: false, pid: 1, ...o });

// ---------- Etiketler ----------
test('etiket: kaydedilir, kısaltılır, boşaltılınca silinir; geçersiz anahtar reddedilir', () => {
  const { store, dir } = tmpStore();
  try {
    assert.deepEqual(store.setLabel('local|TCP:8020', '  Mağaza ön yüz  ', 'x'.repeat(300)), { name: 'Mağaza ön yüz', note: 'x'.repeat(200) });
    assert.equal(store.getLabels()['local|TCP:8020'].name, 'Mağaza ön yüz');
    assert.equal(store.setLabel('local|TCP:8020', '', ''), null);
    assert.equal(store.getLabels()['local|TCP:8020'], undefined);
    assert.equal(store.setLabel('local|TCP:1', 'a\u0000b\nc', '').name, 'a b c', 'kontrol karakterleri temizlenir');
    for (const bad of ['TCP:8020', 'local|TCP:0', 'local|TCP:70000', 'local|ICMP:1', '__proto__|TCP:1', 'local|TCP:80|x', '../x|TCP:1']) assert.throws(() => store.setLabel(bad, 'x', ''), bad);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('etiket ve sunucu kayıtları dosyadan yüklenirken doğrulanır', () => {
  const { store, dir } = tmpStore({
    version: 5,
    labels: { 'local|TCP:3000': { name: '<b>web</b>', note: 5 }, 'evil|TCP:1': { name: 'x' }, 'local|TCP:99999': { name: 'x' }, 'local|TCP:80': 'dizgi' },
    hosts: [{ id: 'habcdef12', name: 'Üretim', target: 'deploy@10.0.0.5', port: 2222 }, { id: 'habcdef13', target: '-oProxyCommand=calc' }, { id: 'x', target: 'a@b' }, { id: 'habcdef14', target: 'a@b', port: 99999 }, 'dizgi']
  });
  try {
    assert.deepEqual(Object.keys(store.getLabels()), ['local|TCP:3000']);
    assert.equal(store.getLabels()['local|TCP:3000'].note, '5');
    assert.deepEqual(store.getHosts(), [{ id: 'habcdef12', name: 'Üretim', target: 'deploy@10.0.0.5', port: 2222 }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sunucu ekleme: adres doğrulanır, kimlik üretilir, silinince etiketleri de gider', () => {
  const { store, dir } = tmpStore();
  try {
    const h = store.addHost({ name: '', target: 'web-prod', port: null });
    assert.match(h.id, /^h[a-f0-9]{10}$/);
    assert.equal(h.name, 'web-prod');
    assert.throws(() => store.addHost({ target: 'web-prod' }), /zaten ekli/);
    for (const bad of ['-oProxyCommand=calc', 'a b', 'u@h;id', 'u@h`id`', '$(id)', 'u@@h', '', 'u@h/../x', 'u@h -p 1']) assert.throws(() => store.addHost({ target: bad }), bad);
    assert.throws(() => store.addHost({ target: 'ok', port: 0 }));
    store.setLabel(`${h.id}|TCP:80`, 'nginx', '');
    store.removeHost(h.id);
    assert.deepEqual(store.getHosts(), []);
    assert.deepEqual(Object.keys(store.getLabels()), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- Dışa aktarma ----------
test('CSV: formül enjeksiyonu engellenir, tırnak ve virgül kaçışlanır', () => {
  assert.equal(exporter.csvCell('=cmd|\' /C calc\'!A0'), "'=cmd|' /C calc'!A0");
  assert.equal(exporter.csvCell('+1'), "'+1");
  assert.equal(exporter.csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(exporter.csvCell('a,b'), '"a,b"');
  assert.equal(exporter.csvCell('de"ne'), '"de""ne"');
  assert.equal(exporter.csvCell(8080), '8080');
  assert.equal(exporter.csvCell('satır\nsonu'), 'satır sonu');
  const csv = exporter.toCsv([row({ port: 8020, app: '=HYPERLINK("http://x")', label: { name: 'Mağaza', note: 'ön yüz' }, http: { role: 'frontend' } })]);
  assert.ok(csv.startsWith('﻿Port,Protokol,Etiket'));
  const line = csv.split('\r\n')[1];
  assert.ok(line.startsWith('8020,TCP,Mağaza,'));
  assert.ok(line.includes('"\'=HYPERLINK(""http://x"")"'));
  assert.ok(line.includes('Ön yüz'));
});

test('Markdown: tablo bozan ve biçimlendiren karakterler kaçışlanır', () => {
  const md = exporter.toMarkdown([row({ port: 3000, app: 'a|b', kind: '<img src=x> *kalın*', label: { name: '`kod`', note: '' } })], { hostname: 'DEV|PC', osLabel: 'Win', scannedAt: Date.UTC(2026, 10, 13, 9, 0) });
  assert.ok(md.includes('# Port listesi: DEV\\|PC'));
  assert.ok(md.includes('2026-11-13 09:00 UTC'));
  const line = md.trim().split('\n').pop();
  assert.ok(line.includes('a\\|b'));
  assert.ok(line.includes('\\<img src=x\\> \\*kalın\\*'));
  assert.ok(line.includes('\\`kod\\`'));
  assert.equal(line.split(/(?<!\\)\|/).length, md.split('\n').find((l) => l.startsWith('| Port')).split('|').length, 'sütun sayısı bozulmaz');
});

// ---------- Değişiklik takibi ----------
test('değişiklikler: ilk taramada olay yok; açılan, kapanan ve ağa açılan port bulunur', () => {
  const a = [row({ port: 3000 }), row({ port: 5432, id: 'tcp:5432:2' })];
  assert.deepEqual(changes.diff(null, a), []);
  const prev = changes.snapshot(a);
  const b = [row({ port: 3000, exposed: true }), row({ port: 8080, id: 'tcp:8080:3', app: 'python.exe', label: { name: 'API' } })];
  const ev = changes.diff(prev, b, 123);
  assert.deepEqual(ev.map((e) => `${e.type}:${e.port}`).sort(), ['closed:5432', 'exposed:3000', 'open:8080']);
  assert.equal(ev.find((e) => e.port === 8080).app, 'API', 'etiket adı kullanılır');
  assert.equal(ev[0].at, 123);
});

test('bildirim kipleri: kapalı, yalnızca ağa açık, tümü', () => {
  const ev = [
    { type: 'open', port: 3000, app: 'a', exposed: false },
    { type: 'open', port: 8080, app: 'b', exposed: true },
    { type: 'exposed', port: 5000, app: 'c', exposed: true },
    { type: 'closed', port: 9, app: 'd', exposed: false }
  ];
  assert.deepEqual(changes.notable(ev, 'off'), []);
  assert.deepEqual(changes.notable(ev, 'exposed').map((e) => e.port), [8080, 5000]);
  assert.deepEqual(changes.notable(ev, 'all').map((e) => e.port), [3000, 8080, 5000]);
  assert.equal(changes.summarize([]), null);
  assert.equal(changes.summarize([ev[2]]).body, ':5000 (c) ağa açık hale geldi');
  const many = changes.summarize(new Array(5).fill(ev[1]));
  assert.match(many.title, /5 port değişikliği/);
  assert.match(many.body, /\+2 değişiklik daha/);
  assert.equal(changes.push(new Array(60).fill(ev[0]), [ev[1]]).length, changes.MAX_EVENTS);
});

// ---------- Docker ----------
test('docker ps çıktısı: yayınlanan portlar konteynere eşlenir', () => {
  assert.deepEqual(docker.publishedPorts('0.0.0.0:8088->80/tcp, [::]:8088->80/tcp, 5432/tcp, 0.0.0.0:53->53/udp'), [
    { host: 8088, container: 80, proto: 'TCP' }, { host: 8088, container: 80, proto: 'TCP' }, { host: 53, container: 53, proto: 'UDP' }
  ]);
  assert.deepEqual(docker.publishedPorts('0.0.0.0:7000-7002->8000-8002/tcp').map((p) => `${p.host}>${p.container}`), ['7000>8000', '7001>8001', '7002>8002']);
  assert.deepEqual(docker.publishedPorts('80/tcp'), [], 'yayınlanmayan port ana makinede yoktur');
  const ps = [
    JSON.stringify({ Names: 'shop-caddy-1', Image: 'caddy:2', Ports: '0.0.0.0:443->443/tcp, 0.0.0.0:8088->80/tcp', Status: 'Up 2 hours', Labels: 'a=b,com.docker.compose.project=shop,com.docker.compose.service=caddy' }),
    'bozuk satır',
    JSON.stringify({ Names: 'db', Image: 'postgres:16', Ports: '5432/tcp', Labels: '' })
  ].join('\n');
  const map = docker.parsePs(ps);
  assert.deepEqual([...map.keys()], ['TCP:443', 'TCP:8088']);
  assert.deepEqual(map.get('TCP:8088'), { name: 'shop-caddy-1', image: 'caddy:2', project: 'shop', service: 'caddy', status: 'Up 2 hours', containerPort: 80 });

  const rows = [row({ port: 8088, app: 'com.docker.backend.exe', group: 'container', kind: 'Docker Desktop' }), row({ port: 8088, proto: 'UDP', app: 'com.docker.backend.exe', group: 'container' }), row({ port: 443, app: 'node.exe', group: 'dev' })];
  assert.equal(docker.apply(rows, map), 1);
  assert.equal(rows[0].kind, 'Docker · shop-caddy-1');
  assert.match(rows[0].killWarning, /docker stop shop-caddy-1/);
  assert.equal(rows[1].container, undefined, 'protokol eşleşmeli');
  assert.equal(rows[2].container, undefined, 'Docker olmayan süreç eşlenmez');
});

// ---------- Uzak tarama ----------
const SAMPLE = [
  '@@PORTY:HOST', 'web-01',
  '@@PORTY:OS', 'PRETTY_NAME="Ubuntu 24.04.1 LTS"',
  '@@PORTY:UID', '1000',
  '@@PORTY:HZ', '100',
  '@@PORTY:BOOT', 'btime 1762992000',
  '@@PORTY:ADDR', '127.0.0.1/8', '10.0.0.5/24', '::1/128', 'bozuk adres!',
  '@@PORTY:PASSWD', 'root:0', 'deploy:1000', 'www-data:33',
  '@@PORTY:SS',
  'tcp   LISTEN 0      511          0.0.0.0:80        0.0.0.0:*    users:(("nginx",pid=812,fd=6))',
  'tcp   LISTEN 0      128        127.0.0.1:8000      0.0.0.0:*    users:(("uvicorn",pid=2040,fd=7))',
  'tcp   ESTAB  0      0          127.0.0.1:51000   127.0.0.1:8000 users:(("nginx",pid=812,fd=12))',
  '@@PORTY:PROC',
  '@@P 812', '812 (nginx) S 1 812 812 0 -1 4194560 1 0 0 0 0 0 0 0 20 0 1 0 5000 1000 200 0', '', '@@C nginx: master process /usr/sbin/nginx ', '@@E /usr/sbin/nginx', '', '@@U 0',
  '@@P 2040', '2040 (uvicorn (w)) S 1 2040 2040 0 -1 4194560 1 0 0 0 0 0 0 0 20 0 1 0 123456 1000 200 0', '', '@@C /srv/app/venv/bin/python -m uvicorn app.main:app --port 8000 DB_PASSWORD=hunter2 ', '@@E /usr/bin/python3.12', '', '@@U 1000',
  '@@P 9', 'bozuk stat satırı', '@@C ', '@@E ', '@@U ',
  '@@PORTY:END', ''
].join('\n');

test('uzak tarama çıktısı yerel taramayla aynı yapıya çevrilir ve analiz edilir', () => {
  const raw = remote.parseRemote(SAMPLE);
  assert.equal(raw.platform, 'linux');
  assert.equal(raw.hostname, 'web-01');
  assert.equal(raw.osLabel, 'Ubuntu 24.04.1 LTS');
  assert.equal(raw.isAdmin, false);
  assert.deepEqual(Object.keys(raw.processes), ['812', '2040']);
  const u = raw.processes[2040];
  assert.equal(u.name, 'uvicorn (w)', 'süreç adındaki parantez ve boşluk korunur');
  assert.equal(u.ticks, '123456');
  assert.equal(u.user, 'deploy');
  assert.equal(u.path, '/usr/bin/python3.12');
  assert.equal(u.started, new Date(1762992000000 + 1234560).toISOString());
  assert.ok(raw.localAddrs.includes('10.0.0.5') && !raw.localAddrs.some((a) => a.includes('bozuk')));
  const m = analyze(raw);
  assert.deepEqual(m.ports.map((p) => p.port), [80, 8000]);
  assert.equal(m.ports[0].exposed, true);
  assert.equal(m.ports[1].conns, 1);
  assert.ok(!m.ports[1].process.cmd.includes('hunter2'), 'uzak komut satırı da maskelenir');
});

test('uzak tarama: eksik yanıt ve ss yokluğu anlaşılır hata verir', () => {
  assert.throws(() => remote.parseRemote(SAMPLE.replace('@@PORTY:END', '')), /eksik yanıt/);
  assert.throws(() => remote.parseRemote('@@PORTY:SS\n@@NOSS\n@@PORTY:PROC\n@@PORTY:END\n'), /"ss" komutu yok/);
  assert.throws(() => remote.parseRemote('<html>captive portal</html>'), /eksik yanıt/);
});

test('ssh adresi: seçenek ya da kabuk karakteri içeremez', () => {
  for (const ok of ['deploy@10.0.0.5', 'web-prod', 'root@srv.example.com', 'u_1@host-2']) assert.equal(remote.validTarget(ok), true, ok);
  for (const bad of ['-oProxyCommand=calc', '-F/tmp/x', 'a b', 'u@h;id', 'u@h|id', 'u@h$(id)', 'u@h\nid', '', 'u@', '@h', 'u@-h', null, 42, 'x'.repeat(400)]) assert.equal(remote.validTarget(bad), false, String(bad));
});

function fakeSpawn(result) {
  const calls = [];
  const impl = (file, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    let input = '';
    child.stdin = { on() {}, end(s) { input = s; calls.push({ file, args, input }); setImmediate(() => { if (result.stderr) child.stderr.emit('data', result.stderr); if (result.out) child.stdout.emit('data', result.out); child.emit('close', result.code); }); } };
    return child;
  };
  return { impl, calls };
}

test('ssh çağrısı: parola sorulmaz, yönlendirme açılmaz, adres "--" sonrasında verilir', async () => {
  if (!remote.sshPath()) return;
  const f = fakeSpawn({ code: 0, out: SAMPLE });
  const raw = await remote.scanRemote({ target: 'deploy@10.0.0.5', port: 2222 }, { spawnImpl: f.impl });
  assert.equal(raw.hostname, 'web-01');
  const { args, input, file } = f.calls[0];
  assert.match(file, /ssh(\.exe)?$/);
  assert.ok(path.isAbsolute(file));
  for (const opt of ['BatchMode=yes', 'ClearAllForwardings=yes', 'ForwardAgent=no', 'PermitLocalCommand=no', 'RemoteCommand=none']) assert.ok(args.includes(opt), opt);
  assert.deepEqual(args.slice(-5), ['-p', '2222', '--', 'deploy@10.0.0.5', 'sh']);
  assert.equal(input, remote.SCAN_SCRIPT, 'sunucuya yalnızca sabit betik gönderilir');
  await assert.rejects(remote.scanRemote({ target: '-oProxyCommand=calc' }, { spawnImpl: f.impl }), /Geçersiz sunucu/);
  assert.equal(f.calls.length, 1, 'geçersiz adreste ssh hiç çalıştırılmaz');
});

test('ssh hataları anlaşılır mesaja çevrilir', async () => {
  if (!remote.sshPath()) return;
  const run = (stderr) => remote.scanRemote({ target: 'h' }, { spawnImpl: fakeSpawn({ code: 255, stderr }).impl });
  await assert.rejects(run('deploy@h: Permission denied (publickey).'), /parola sormaz/);
  await assert.rejects(run('Host key verification failed.'), /anahtarı doğrulanamadı/);
  await assert.rejects(run('ssh: connect to host h port 22: Connection refused'), /ulaşılamadı/);
  await assert.rejects(run('ssh: Could not resolve hostname h'), /çözülemedi/);
});

test('uzak sonlandırma: yalnızca sayılar gömülür, kimlik sunucuda yeniden doğrulanır', async () => {
  if (!remote.sshPath()) return;
  const ok = fakeSpawn({ code: 0 });
  assert.deepEqual(await remote.killRemote({ target: 'h' }, 2040, '123456', { spawnImpl: ok.impl }), { ok: true });
  const script = ok.calls[0].input;
  assert.ok(script.indexOf('[ "$t" = "123456" ] || exit 4') < script.indexOf('kill -TERM 2040'));
  assert.ok(!/sudo/.test(script));
  assert.equal((await remote.killRemote({ target: 'h' }, 2040, '1; rm -rf /', { spawnImpl: ok.impl })).ok, false);
  assert.equal((await remote.killRemote({ target: 'h' }, 1, '5', { spawnImpl: ok.impl })).ok, false, 'PID 1 korunur');
  assert.equal(ok.calls.length, 1);
  assert.match((await remote.killRemote({ target: 'h' }, 2040, '5', { spawnImpl: fakeSpawn({ code: 4 }).impl })).error, /değişmiş/);
  assert.match((await remote.killRemote({ target: 'h' }, 2040, '5', { spawnImpl: fakeSpawn({ code: 1 }).impl })).error, /yetkin yok/);
});
