'use strict';
// Docker ayrıntısı: "com.docker.backend" gibi tek bir süreç adı yerine, portu yayınlayan konteynerin adını,
// imajını ve compose projesini gösterir. Yalnızca \`docker ps\` çalıştırır (salt-okunur).

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { sys32, safeCwd, safeEnv } = require('./actions');

const TTL_MS = 20000;
let cache = { at: 0, map: null };
let exePromise = null;

function candidates() {
  if (process.platform === 'win32') {
    return [process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean).map((b) => path.join(b, 'Docker', 'Docker', 'resources', 'bin', 'docker.exe'));
  }
  return ['/usr/bin/docker', '/usr/local/bin/docker', '/snap/bin/docker'];
}

function findDocker() {
  if (!exePromise) {
    exePromise = new Promise((resolve) => {
      const hit = candidates().find((p) => fs.existsSync(p));
      if (hit) return resolve(hit);
      // PATH araması System32'den, mutlak yollu where.exe ile yapılır (çalışma klasöründeki sahte docker.exe bulunmasın)
      const cmd = process.platform === 'win32' ? sys32('where.exe') : '/usr/bin/which';
      execFile(cmd, ['docker'], { windowsHide: true, timeout: 4000, cwd: safeCwd(), env: safeEnv() }, (err, out) => {
        const found = err ? null : String(out).split(/\r?\n/).map((s) => s.trim()).find(Boolean);
        resolve(found && path.isAbsolute(found) ? found : null);
      });
    });
  }
  return exePromise;
}

const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

/** "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp, 5432/tcp" içinden yayınlanan (ana makine) portları çıkarır. */
function publishedPorts(ports) {
  const out = [];
  for (const part of String(ports || '').split(',')) {
    const m = /:(\d{1,5})(?:-(\d{1,5}))?->(\d{1,5})(?:-\d{1,5})?\/(tcp|udp)\s*$/.exec(part.trim());
    if (!m) continue;
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (to < from || to - from > 2000) continue;
    for (let p = from; p <= to; p++) out.push({ host: p, container: Number(m[3]) + (p - from), proto: m[4].toUpperCase() });
  }
  return out;
}

function labelOf(labels, key) {
  for (const kv of String(labels || '').split(',')) {
    const i = kv.indexOf('=');
    if (i > 0 && kv.slice(0, i) === key) return kv.slice(i + 1);
  }
  return '';
}

/** \`docker ps --format '{{json .}}'\` çıktısını "TCP:8080" -> konteyner bilgisi eşlemesine çevirir. */
function parsePs(text) {
  const map = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (!j || typeof j !== 'object') continue;
    const info = {
      name: clip(j.Names, 80),
      image: clip(j.Image, 120),
      project: clip(labelOf(j.Labels, 'com.docker.compose.project'), 80),
      service: clip(labelOf(j.Labels, 'com.docker.compose.service'), 80),
      status: clip(j.Status, 60)
    };
    if (!info.name) continue;
    for (const p of publishedPorts(j.Ports)) {
      const key = `${p.proto}:${p.host}`;
      if (!map.has(key)) map.set(key, { ...info, containerPort: p.container });
    }
  }
  return map;
}

function list(now = Date.now()) {
  if (cache.map && now - cache.at < TTL_MS) return Promise.resolve(cache.map);
  return findDocker().then((exe) => new Promise((resolve) => {
    if (!exe) { cache = { at: now, map: new Map() }; return resolve(cache.map); }
    execFile(exe, ['ps', '--no-trunc', '--format', '{{json .}}'], { windowsHide: true, timeout: 5000, cwd: safeCwd(), env: safeEnv(), maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (err, out) => {
      cache = { at: Date.now(), map: err ? new Map() : parsePs(out) };
      resolve(cache.map);
    });
  }));
}

const DOCKER_PROC = /^(com\.docker\.backend|docker-proxy|dockerd|wslrelay|vpnkit|com\.docker\.vpnkit|rootlesskit)(\.exe)?$/i;

/** Docker'ın yayınladığı portlara konteyner bilgisini işler. */
function apply(rows, map) {
  if (!map || !map.size) return 0;
  let n = 0;
  for (const r of rows) {
    if (r.group !== 'container' && !DOCKER_PROC.test(r.app)) continue;
    const c = map.get(`${r.proto}:${r.port}`);
    if (!c) continue;
    r.container = c;
    r.kind = `Docker · ${c.name}`;
    r.killWarning = `Bu süreç Docker'ın kendisidir; sonlandırırsan tüm konteynerler durur. Yalnızca bu konteyneri durdurmak için: docker stop ${c.name}`;
    n++;
  }
  return n;
}

module.exports = { parsePs, publishedPorts, apply, list, findDocker, labelOf };
