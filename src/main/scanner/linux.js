'use strict';
// Linux tarayıcısı: `ss -H -tunap` + /proc. Başka kullanıcıların süreçleri için root gerekir.

const { execFile } = require('node:child_process');
const { safeEnv } = require('../actions');
const fs = require('node:fs');
const os = require('node:os');

/** "127.0.0.1:5432", "[::1]:80", "*:22", "127.0.0.53%lo:53" -> { addr, port } */
function splitAddr(s) {
  const i = s.lastIndexOf(':');
  if (i < 0) return { addr: s, port: 0 };
  let addr = s.slice(0, i).replace(/^\[|\]$/g, '');
  const port = s.slice(i + 1) === '*' ? 0 : Number(s.slice(i + 1)) || 0;
  addr = addr.replace(/%.*$/, '');
  if (addr === '*') addr = '0.0.0.0';
  return { addr, port };
}

const STATE = {
  LISTEN: 'Listen',
  ESTAB: 'Established',
  'CLOSE-WAIT': 'CloseWait',
  'TIME-WAIT': 'TimeWait',
  'FIN-WAIT-1': 'FinWait1',
  'FIN-WAIT-2': 'FinWait2',
  'SYN-SENT': 'SynSent',
  'SYN-RECV': 'SynReceived',
  'LAST-ACK': 'LastAck',
  CLOSING: 'Closing',
  UNCONN: 'Listen'
};

/** `ss -H -tunap` çıktısını soket listesine çevirir. */
function parseSs(text) {
  const sockets = [];
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(/\s+/);
    if (parts.length < 6) continue;
    const proto = parts[0].startsWith('udp') ? 'udp' : parts[0].startsWith('tcp') ? 'tcp' : null;
    if (!proto) continue;
    const state = STATE[parts[1]] || parts[1];
    const local = splitAddr(parts[4]);
    const remote = splitAddr(parts[5]);
    const pm = /pid=(\d+)/.exec(t);
    // UDP'de yalnızca bağlanmamış (UNCONN) uç noktalar "dinleyen" sayılır.
    if (proto === 'udp' && parts[1] !== 'UNCONN') continue;
    sockets.push({
      proto,
      state,
      localAddr: local.addr,
      localPort: local.port,
      remoteAddr: proto === 'udp' ? '' : remote.addr,
      remotePort: proto === 'udp' ? 0 : remote.port,
      pid: pm ? Number(pm[1]) : 0
    });
  }
  return sockets;
}

function readSafe(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch { return null; }
}

function bootTimeMs() {
  const m = /^btime\s+(\d+)/m.exec(readSafe('/proc/stat') || '');
  return m ? Number(m[1]) * 1000 : null;
}

function passwdMap() {
  const map = new Map();
  for (const l of (readSafe('/etc/passwd') || '').split('\n')) {
    const f = l.split(':');
    if (f.length > 2) map.set(Number(f[2]), f[0]);
  }
  return map;
}

function readProcess(pid, ctx) {
  const stat = readSafe(`/proc/${pid}/stat`);
  if (!stat) return null;
  // comm parantezli ve boşluk içerebilir; son ")" sonrasını böl.
  const close = stat.lastIndexOf(')');
  const comm = stat.slice(stat.indexOf('(') + 1, close);
  const rest = stat.slice(close + 2).split(' ');
  const ppid = Number(rest[1]);
  const startTicks = Number(rest[19]);
  const cmdline = (readSafe(`/proc/${pid}/cmdline`) || '').split('\0').filter(Boolean).join(' ');
  let exe = null;
  try { exe = fs.readlinkSync(`/proc/${pid}/exe`); } catch { /* izin yok */ }
  const uid = /^Uid:\s+(\d+)/m.exec(readSafe(`/proc/${pid}/status`) || '');
  return {
    pid,
    ppid,
    name: comm,
    path: exe,
    cmd: cmdline || null,
    started: ctx.boot && startTicks ? new Date(ctx.boot + (startTicks / ctx.hz) * 1000).toISOString() : null,
    user: uid ? ctx.users.get(Number(uid[1])) || uid[1] : null
  };
}

function osLabel() {
  const m = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(readSafe('/etc/os-release') || '');
  return m ? m[1] : 'Linux';
}

function scanLinux() {
  return new Promise((resolve, reject) => {
    execFile('ss', ['-H', '-tunap'], { maxBuffer: 64 * 1024 * 1024, timeout: 20000, encoding: 'utf8', env: safeEnv() }, (err, stdout) => {
      if (err) return reject(new Error('`ss` çalıştırılamadı (iproute2 kurulu mu?).'));
      const sockets = parseSs(stdout);
      const ctx = { boot: bootTimeMs(), hz: 100, users: passwdMap() };
      const processes = {};
      const want = new Set(sockets.map((s) => s.pid).filter(Boolean));
      for (const pid of [...want]) {
        const p = readProcess(pid, ctx);
        if (p) {
          processes[pid] = p;
          if (p.ppid && !processes[p.ppid]) want.add(p.ppid);
        }
      }
      for (const pid of want) if (!processes[pid]) { const p = readProcess(pid, ctx); if (p) processes[pid] = p; }
      resolve({
        platform: 'linux',
        isAdmin: typeof process.getuid === 'function' && process.getuid() === 0,
        hostname: os.hostname(),
        osLabel: osLabel(),
        processes,
        sockets,
        excludedRanges: []
      });
    });
  });
}

module.exports = { scanLinux, parseSs, splitAddr };
