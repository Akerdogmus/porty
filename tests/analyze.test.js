'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze, buildGraph, isProtected, bindInfo } = require('../src/main/analyze');
const { Tracker } = require('../src/main/tracker');

const proc = (pid, name, extra = {}) => ({ pid, ppid: 1, name, path: null, cmd: null, started: '2026-01-01T00:00:00Z', user: null, services: [], ...extra });
const sock = (proto, state, la, lp, ra, rp, pid) => ({ proto, state, localAddr: la, localPort: lp, remoteAddr: ra, remotePort: rp, pid });

function raw(sockets, processes) {
  return { platform: 'win32', isAdmin: false, hostname: 'T', osLabel: 'Test', scannedAt: 1000, localAddrs: ['127.0.0.1', '192.168.1.5', '::1'], excludedRanges: [], processes, sockets };
}

// Next.js(3000, pid 10) -> Postgres(5432, pid 20); Chrome(pid 30) -> Next.js; Chrome -> google (dış)
const fixture = () => raw(
  [
    sock('tcp', 'Listen', '127.0.0.1', 3000, '0.0.0.0', 0, 10),
    sock('tcp', 'Listen', '127.0.0.1', 5432, '0.0.0.0', 0, 20),
    sock('tcp', 'Listen', '::', 5432, '::', 0, 20),
    sock('tcp', 'Established', '127.0.0.1', 53020, '127.0.0.1', 5432, 10), // istemci tarafı
    sock('tcp', 'Established', '127.0.0.1', 5432, '127.0.0.1', 53020, 20), // sunucu tarafı (sayılmamalı)
    sock('tcp', 'Established', '127.0.0.1', 52311, '127.0.0.1', 3000, 30),
    sock('tcp', 'Established', '127.0.0.1', 3000, '127.0.0.1', 52311, 10),
    sock('tcp', 'Established', '192.168.1.5', 61203, '142.250.1.1', 443, 30),
    sock('tcp', 'TimeWait', '127.0.0.1', 55555, '127.0.0.1', 3000, 0),
    sock('udp', 'Listen', '0.0.0.0', 5353, '', 0, 30)
  ],
  {
    10: proc(10, 'node.exe', { cmd: 'node node_modules\\next\\dist\\bin\\next dev' }),
    20: proc(20, 'postgres.exe'),
    30: proc(30, 'chrome.exe'),
    4: proc(4, 'System')
  }
);

test('aynı port IPv4+IPv6 tek satırda birleşir', () => {
  const m = analyze(fixture());
  const pg = m.ports.filter((p) => p.port === 5432);
  assert.equal(pg.length, 1);
  assert.deepEqual(pg[0].binds, ['127.0.0.1', '::']);
  assert.equal(pg[0].exposure, 'all');
});

test('loopback bağlantı yalnızca istemci tarafından bir kez sayılır', () => {
  const m = analyze(fixture());
  const local = m.connections.filter((c) => !c.ext);
  assert.equal(local.length, 2);
  const pg = m.ports.find((p) => p.port === 5432);
  assert.equal(pg.incoming.length, 1);
  assert.equal(pg.incoming[0].app, 'node.exe');
  const next = m.ports.find((p) => p.port === 3000);
  assert.equal(next.incoming.length, 1);
  assert.equal(next.outgoing.length, 1);
  assert.equal(next.conns, 1, 'durum yalnızca bu porta bağlanan istemcileri sayar; giden bağlantılar süreç düzeyindedir');
});

test('dış bağlantılar işaretlenir, TimeWait sayılmaz', () => {
  const m = analyze(fixture());
  assert.equal(m.connections.filter((c) => c.ext).length, 1);
  assert.equal(m.meta.counts.connections, 3);
  assert.ok(!m.connections.some((c) => c.state === 'TimeWait'));
});

test('servis tahmini komut satırından yapılır', () => {
  const m = analyze(fixture());
  assert.match(m.ports.find((p) => p.port === 3000).kind, /Next\.js/);
  assert.equal(m.ports.find((p) => p.port === 5432).kind, 'PostgreSQL');
  assert.equal(m.ports.find((p) => p.port === 3000).web, true);
});

test('bindInfo: loopback / LAN / wildcard', () => {
  assert.equal(bindInfo(new Set(['127.0.0.1', '::1'])).exposure, 'local');
  assert.equal(bindInfo(new Set(['192.168.1.5'])).exposure, 'lan');
  assert.equal(bindInfo(new Set(['0.0.0.0'])).exposure, 'all');
});

test('korumalı süreçler', () => {
  assert.equal(isProtected(proc(4, 'System'), 'win32'), true);
  assert.equal(isProtected(proc(99, 'svchost.exe'), 'win32'), true);
  assert.equal(isProtected(proc(99, 'node.exe'), 'win32'), false);
  assert.equal(isProtected(proc(1, 'systemd'), 'linux'), true);
});

test('servis haritası katmanları: istemci -> servis -> veri', () => {
  const m = analyze(fixture());
  const g = buildGraph(m.ports, m.connections);
  const layer = (name) => g.nodes.find((n) => n.name === name).layer;
  assert.equal(layer('chrome.exe'), 0);
  assert.equal(layer('node.exe'), 1);
  assert.equal(layer('postgres.exe'), 2);
  assert.equal(g.edges.length, 2);
});

test('tracker: bağlantısız servis eşik sonrası boşta olur, bağlantı gelince sıfırlanır', () => {
  const t = new Tracker();
  const mk = (conns) => [{ id: 'tcp:9229:5', proto: 'TCP', protected: false, conns, incoming: Array(conns).fill({}), outgoing: [], process: { started: 'x' } }];
  const HOUR = 3600 * 1000;
  let rows = mk(0);
  t.apply(rows, 0, HOUR);
  assert.equal(rows[0].idle, false);
  rows = mk(0);
  t.apply(rows, 2 * HOUR, HOUR);
  assert.equal(rows[0].idle, true);
  assert.match(rows[0].idleText, /saattir/);
  rows = mk(1);
  t.apply(rows, 2.5 * HOUR, HOUR);
  assert.equal(rows[0].idle, false);
});

test('tracker: yeniden başlayan süreç (farklı başlangıç zamanı) sayacı sıfırlar', () => {
  const t = new Tracker();
  const row = (started) => [{ id: 'tcp:1:1', proto: 'TCP', protected: false, conns: 0, incoming: [], outgoing: [], process: { started } }];
  t.apply(row('a'), 0, 1000);
  const r2 = row('b');
  t.apply(r2, 5000, 1000);
  assert.equal(r2[0].idle, false);
});
