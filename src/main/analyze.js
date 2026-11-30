'use strict';
// Ham soket/süreç taramasını arayüzün kullandığı modele çevirir (saf fonksiyonlar, test edilebilir).

const { describe, bare } = require('./describe');
const { parseCommand } = require('./cmdparse');
const { GROUPS, groupOf } = require('./group');

const isLoopback = (a) => a === '::1' || /^127\./.test(a);
const isWildcard = (a) => a === '0.0.0.0' || a === '::';

// Kapatılmaması gereken sistem süreçleri.
const PROTECTED_WIN = new Set(['system', 'svchost', 'csrss', 'wininit', 'services', 'lsass', 'smss', 'winlogon', 'registry', 'dwm', 'fontdrvhost', 'lsm', 'system idle process', 'memory compression']);
const PROTECTED_LINUX = new Set(['systemd', 'init', 'systemd-resolve', 'systemd-resolved', 'dbus-daemon', 'networkmanager']);
// Kapatılabilir ama sonuçları ağır olanlar.
const WARN = {
  sshd: 'SSH sunucusunu kapatırsan yeni uzak bağlantı kabul edilmez.',
  dockerd: 'Docker motorunu kapatırsan tüm konteynerler durur.',
  'com.docker.backend': 'Docker Desktop kapanırsa tüm konteynerler durur.',
  explorer: 'Windows kabuğu (masaüstü, görev çubuğu) yeniden başlar.',
  chrome: 'Tarayıcının tüm sekmeleri kapanabilir.',
  msedge: 'Tarayıcının tüm sekmeleri kapanabilir.',
  firefox: 'Tarayıcının tüm sekmeleri kapanabilir.',
  code: 'VS Code ve kapanmamış çalışmaları etkilenebilir.'
};

const WINDIR = (process.env.SystemRoot || 'C:\\Windows').toLowerCase().replace(/[\\/]+$/, '');
const inWindowsDir = (p) => String(p).toLowerCase().replace(/\//g, '\\').startsWith(WINDIR + '\\');
/** Sistem süreci adını taşıyan ama sistem klasöründe olmayan süreç (şüpheli). */
const looksSpoofed = (proc, platform) => platform === 'win32' && !!proc && !!proc.path && proc.pid > 4 && PROTECTED_WIN.has(bare(proc.name)) && !inWindowsDir(proc.path);

function isProtected(proc, platform) {
  if (!proc) return false;
  const n = bare(proc.name);
  if (platform === 'win32') {
    if (proc.pid === 0 || proc.pid === 4) return true;
    if (!PROTECTED_WIN.has(n)) return false;
    // Herhangi bir program kendine "svchost.exe" adını verebilir: yolu okunabiliyorsa Windows klasöründe olmalı.
    return !proc.path || inWindowsDir(proc.path);
  }
  if (proc.pid === 1) return true;
  return PROTECTED_LINUX.has(n);
}

function bindInfo(binds) {
  const list = [...binds];
  const wildcard = list.some(isWildcard);
  const lan = list.some((a) => !isWildcard(a) && !isLoopback(a));
  const exposure = wildcard ? 'all' : lan ? 'lan' : 'local';
  let display;
  if (wildcard) display = list.includes('0.0.0.0') ? '0.0.0.0' : '::';
  else if (list.length === 1) display = list[0];
  else display = list.find((a) => !isLoopback(a)) || list[0];
  return { exposure, exposed: exposure !== 'local', display };
}

/**
 * @param {object} raw  scanner çıktısı
 * @returns {{meta: object, ports: object[], connections: object[]}}
 */
function analyze(raw) {
  const procs = raw.processes || {};
  const platform = raw.platform;
  const localSet = new Set(raw.localAddrs || []);
  const isLocalAddr = (a) => isLoopback(a) || localSet.has(a);

  // 1) Dinleyiciler
  const listeners = new Map();
  const tcpListenPorts = new Map(); // port -> listener key
  for (const s of raw.sockets) {
    const listening = s.proto === 'udp' || s.state === 'Listen';
    if (!listening || !s.localPort) continue;
    const key = `${s.proto}:${s.localPort}:${s.pid}`;
    let l = listeners.get(key);
    if (!l) {
      l = { key, proto: s.proto, port: s.localPort, pid: s.pid, binds: new Set() };
      listeners.set(key, l);
    }
    l.binds.add(s.localAddr);
    if (s.proto === 'tcp' && !tcpListenPorts.has(s.localPort)) tcpListenPorts.set(s.localPort, key);
  }

  const procOf = (pid) => procs[pid] || { pid, ppid: 0, name: pid === 4 ? 'System' : pid === 0 ? 'System Idle Process' : '(bilinmeyen süreç)', path: null, cmd: null, started: null, user: null };

  // 2) Bağlantılar (her bağlantı bir kez: istemci tarafından)
  const connections = [];
  let seq = 0;
  for (const s of raw.sockets) {
    if (s.proto !== 'tcp') continue;
    if (s.state !== 'Established' && s.state !== 'CloseWait') continue;
    const serverSide = tcpListenPorts.has(s.localPort);
    const remoteLocal = isLocalAddr(s.remoteAddr);
    if (serverSide) {
      if (remoteLocal) continue; // istemci tarafı zaten sayıldı
      const tp = procOf(s.pid);
      connections.push({
        id: ++seq, state: s.state, ext: true, dir: 'in',
        fromPid: null, fromApp: s.remoteAddr, fromAddr: `${s.remoteAddr}:${s.remotePort}`,
        toPid: s.pid, toApp: tp.name, toPort: s.localPort, toKey: tcpListenPorts.get(s.localPort), toAddr: `${s.localAddr}:${s.localPort}`
      });
    } else if (remoteLocal && tcpListenPorts.has(s.remotePort)) {
      const fp = procOf(s.pid);
      const toKey = tcpListenPorts.get(s.remotePort);
      const target = listeners.get(toKey);
      connections.push({
        id: ++seq, state: s.state, ext: false, dir: 'out',
        fromPid: s.pid, fromApp: fp.name, fromAddr: `${s.localAddr}:${s.localPort}`,
        toPid: target.pid, toApp: procOf(target.pid).name, toPort: s.remotePort, toKey, toAddr: `${s.remoteAddr}:${s.remotePort}`
      });
    } else if (!remoteLocal) {
      const fp = procOf(s.pid);
      connections.push({
        id: ++seq, state: s.state, ext: true, dir: 'out',
        fromPid: s.pid, fromApp: fp.name, fromAddr: `${s.localAddr}:${s.localPort}`,
        toPid: null, toApp: s.remoteAddr, toPort: s.remotePort, toKey: null, toAddr: `${s.remoteAddr}:${s.remotePort}`
      });
    }
  }

  // 3) Port satırları
  const ports = [];
  for (const l of listeners.values()) {
    const proc = procOf(l.pid);
    const info = bindInfo(l.binds);
    const d = describe({ port: l.port, proto: l.proto, proc });
    const incoming = connections
      .filter((c) => c.toKey === l.key)
      .map((c) => ({ app: c.fromApp, pid: c.fromPid, addr: c.fromAddr, ext: c.ext }));
    const outgoing = l.proto === 'tcp'
      ? connections
          .filter((c) => c.dir === 'out' && c.fromPid === l.pid && c.fromPid !== 0)
          .map((c) => ({ app: c.toApp, pid: c.toPid, addr: c.toAddr, ext: c.ext }))
      : [];
    const parent = proc.ppid && procs[proc.ppid] ? `${procs[proc.ppid].name} (PID ${proc.ppid})` : null;
    const name = bare(proc.name);
    const prot = isProtected(proc, platform);
    const cmdInfo = parseCommand(proc.cmd, proc.name, proc.services);
    const group = groupOf(proc, d, procs, prot);
    let kind = d.kind;
    // VS Code'un Remote-SSH "Ports" sekmesi: editör süreci uzak portu SSH üzerinden yerel porta bağlar.
    if (group === 'vscode' && l.proto === 'tcp' && [...incoming, ...outgoing].some((x) => /^ssh(\.exe)?$/i.test(x.app))) {
      kind = 'VS Code port yönlendirmesi (SSH)';
      cmdInfo.summary = 'VS Code, uzak bir sunucudaki bu portu SSH üzerinden bu bilgisayara yönlendiriyor olabilir (Remote-SSH, "Ports" sekmesi). İşin bitince VS Code’da yönlendirmeyi kapatabilirsin.';
    }
    ports.push({
      group,
      groupLabel: (GROUPS.find((g) => g.id === group) || {}).label,
      cmdInfo,
      id: l.key,
      port: l.port,
      proto: l.proto.toUpperCase(),
      pid: l.pid,
      app: proc.name,
      kind,
      cat: d.cat,
      web: d.web,
      binds: [...l.binds].sort(),
      bind: info.display,
      exposure: info.exposure,
      exposed: info.exposed,
      protected: prot,
      killWarning: looksSpoofed(proc, platform) ? 'Bu süreç bir Windows sistem sürecinin adını taşıyor ama Windows klasöründe değil. Gerçek bir sistem süreci olmayabilir; konumunu kontrol et.' : WARN[name] || null,
      // Komut satırı gizli değerler maskelenmiş haliyle arayüze ve asistana gider
      process: { pid: proc.pid, name: proc.name, path: proc.path, cmd: proc.cmd ? cmdInfo.raw : proc.cmd, started: proc.started, user: proc.user, parent },
      incoming,
      outgoing,
      // "Bağlı" = bu porta bağlanan istemci var. Giden bağlantılar süreç düzeyindedir (aynı sürecin
      // tüm portlarında tekrar eder), bu yüzden durumu belirlemez; ayrıntı kartında ayrıca gösterilir.
      conns: incoming.length
    });
  }
  ports.sort((a, b) => a.port - b.port || a.proto.localeCompare(b.proto) || a.pid - b.pid);

  const meta = {
    platform,
    hostname: raw.hostname,
    osLabel: raw.osLabel,
    isAdmin: raw.isAdmin,
    scannedAt: raw.scannedAt,
    excludedRanges: raw.excludedRanges || [],
    counts: {
      listening: ports.length,
      tcp: ports.filter((p) => p.proto === 'TCP').length,
      udp: ports.filter((p) => p.proto === 'UDP').length,
      connections: connections.length,
      external: connections.filter((c) => c.ext).length,
      exposed: ports.filter((p) => p.exposed).length
    },
    groups: GROUPS.map((g) => ({ ...g, count: ports.filter((p) => p.group === g.id).length }))
  };
  return { meta, ports, connections };
}

/**
 * Servis haritası: yerel bağlantılardan düğüm/kenar üretir ve düğümleri katmanlara ayırır
 * (istemciler → ... → veri katmanı). Boşta kalan dinleyiciler de son sütunda gösterilir.
 */
function buildGraph(ports, connections) {
  const listenerPids = new Map(); // pid -> ports[]
  for (const p of ports) {
    if (p.proto !== 'TCP') continue;
    if (!listenerPids.has(p.pid)) listenerPids.set(p.pid, []);
    listenerPids.get(p.pid).push(p);
  }
  const nodes = new Map();
  const ensure = (pid, app) => {
    const isL = pid != null && listenerPids.has(pid);
    const id = isL ? `p${pid}` : `n:${app}`;
    if (!nodes.has(id)) {
      const lp = isL ? listenerPids.get(pid) : [];
      nodes.set(id, {
        id, name: app, ports: lp.map((x) => x.port), kind: lp[0] ? lp[0].kind : 'İstemci',
        isListener: isL, exposed: lp.some((x) => x.exposed), idle: false, count: 0, layer: 0
      });
    }
    return nodes.get(id);
  };

  const edgeMap = new Map();
  for (const c of connections) {
    if (c.ext || c.toPid == null || c.fromPid == null) continue;
    const a = ensure(c.fromPid, c.fromApp);
    const b = ensure(c.toPid, c.toApp);
    if (a.id === b.id) continue;
    const k = `${a.id}>${b.id}`;
    if (!edgeMap.has(k)) edgeMap.set(k, { from: a.id, to: b.id, count: 0 });
    edgeMap.get(k).count++;
    a.count++;
    b.count++;
  }

  // Boşta dinleyiciler
  let extra = 0;
  for (const [pid, list] of listenerPids) {
    const id = `p${pid}`;
    if (nodes.has(id)) { nodes.get(id).idle = list.every((x) => x.idle); continue; }
    if (list.every((x) => x.idle) && extra < 6) {
      const n = ensure(pid, list[0].app);
      n.idle = true;
      extra++;
    }
  }

  // Katmanlama (en uzun yol, döngülere karşı sınırlı yineleme)
  const edges = [...edgeMap.values()];
  const MAX_LAYER = 3;
  for (let i = 0; i < 6; i++) {
    let changed = false;
    for (const e of edges) {
      const a = nodes.get(e.from), b = nodes.get(e.to);
      const want = Math.min(MAX_LAYER, a.layer + 1);
      if (b.layer < want) { b.layer = want; changed = true; }
    }
    if (!changed) break;
  }
  const connected = new Set(edges.flatMap((e) => [e.from, e.to]));
  const maxLayer = Math.max(1, ...[...nodes.values()].filter((n) => connected.has(n.id)).map((n) => n.layer));
  for (const n of nodes.values()) if (!connected.has(n.id)) n.layer = maxLayer;

  let list = [...nodes.values()];
  if (list.length > 30) {
    list = list.sort((a, b) => b.count - a.count).slice(0, 30);
  }
  const keep = new Set(list.map((n) => n.id));
  list.sort((a, b) => a.layer - b.layer || (a.ports[0] || 0) - (b.ports[0] || 0) || a.name.localeCompare(b.name));
  return {
    nodes: list,
    edges: edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    layers: Math.max(...list.map((n) => n.layer), 0) + 1
  };
}

module.exports = { analyze, buildGraph, isProtected, bindInfo };
