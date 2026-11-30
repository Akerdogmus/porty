'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSs, splitAddr } = require('../src/main/scanner/linux');
const { normalize, parseExcludedRanges } = require('../src/main/scanner/windows');
const { safeLocalUrl } = require('../src/main/actions');
const { describe } = require('../src/main/describe');

test('ss: adres ayrıştırma', () => {
  assert.deepEqual(splitAddr('127.0.0.1:5432'), { addr: '127.0.0.1', port: 5432 });
  assert.deepEqual(splitAddr('[::1]:80'), { addr: '::1', port: 80 });
  assert.deepEqual(splitAddr('*:22'), { addr: '0.0.0.0', port: 22 });
  assert.deepEqual(splitAddr('127.0.0.53%lo:53'), { addr: '127.0.0.53', port: 53 });
  assert.deepEqual(splitAddr('[fe80::1%eth0]:5353'), { addr: 'fe80::1', port: 5353 });
});

test('ss: tcp/udp satırları', () => {
  const out = [
    'tcp   LISTEN 0 4096 127.0.0.1:5432 0.0.0.0:* users:(("postgres",pid=5120,fd=7))',
    'tcp   ESTAB  0 0    127.0.0.1:53020 127.0.0.1:5432 users:(("node",pid=14820,fd=21))',
    'tcp   TIME-WAIT 0 0 127.0.0.1:55 127.0.0.1:3000',
    'udp   UNCONN 0 0 0.0.0.0:5353 0.0.0.0:* users:(("chrome",pid=7712,fd=40),("chrome",pid=7713,fd=40))',
    'udp   ESTAB  0 0 10.0.0.2:4000 10.0.0.9:4001 users:(("x",pid=1,fd=1))'
  ].join('\n');
  const s = parseSs(out);
  assert.equal(s.length, 4); // bağlı UDP elenir
  assert.equal(s[0].state, 'Listen');
  assert.equal(s[0].pid, 5120);
  assert.equal(s[1].state, 'Established');
  assert.equal(s[1].remotePort, 5432);
  assert.equal(s[2].pid, 0);
  assert.equal(s[3].proto, 'udp');
  assert.equal(s[3].pid, 7712);
});

test('netsh dışlanan aralıklar (dil bağımsız)', () => {
  const text = `
Protocol tcp Port Exclusion Ranges

Start Port    End Port
----------    --------
      1723        1723
     49152       49251
     50000       50059     *

* - Administered port exclusions.`;
  assert.deepEqual(parseExcludedRanges(text), [[1723, 1723], [49152, 49251], [50000, 50059]]);
});

test('windows normalize: tek elemanlı JSON ve IPv6 bölge eki', () => {
  const raw = normalize({
    isAdmin: false,
    hostname: 'PC',
    os: 'Windows 11',
    procs: { pid: 4, ppid: 0, name: 'System', path: null, cmd: null, created: null },
    users: [],
    svcs: [{ pid: 4, name: 'X', display: 'Ex' }],
    tcp: [{ la: 'fe80::1%17', lp: 139, ra: '::', rp: 0, state: 'Listen', pid: 4 }],
    udp: { la: '0.0.0.0', lp: 5353, pid: 4 },
    excl: ''
  });
  assert.equal(raw.sockets.length, 2);
  assert.equal(raw.sockets[0].localAddr, 'fe80::1');
  assert.equal(raw.processes[4].services[0].display, 'Ex');
});

test('safeLocalUrl yalnızca yerel adresleri kabul eder', () => {
  assert.ok(safeLocalUrl('http://localhost:3000'));
  assert.ok(safeLocalUrl('http://127.0.0.1:8080/api'));
  assert.equal(safeLocalUrl('http://evil.com:3000'), null);
  assert.equal(safeLocalUrl('file:///etc/passwd'), null);
  assert.equal(safeLocalUrl('http://localhost:99999x'), null);
  assert.equal(safeLocalUrl('http://localhost.evil.com:3000'), null);
});

test('describe: svchost ve System portlara göre', () => {
  assert.match(describe({ port: 3389, proto: 'tcp', proc: { name: 'svchost.exe', cmd: 'svchost.exe -k NetworkService -s TermService' } }).kind, /Uzak Masaüstü.*TermService/);
  assert.equal(describe({ port: 445, proto: 'tcp', proc: { name: 'System' } }).kind, 'SMB dosya paylaşımı');
  assert.equal(describe({ port: 9229, proto: 'tcp', proc: { name: 'node.exe', cmd: 'node --inspect=9229 server.js' } }).kind, 'Node.js hata ayıklayıcı');
});
