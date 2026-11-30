'use strict';
// Portları kullanıcıya anlamlı gruplara ayırır: VS Code, Docker/WSL, veritabanı, tarayıcı, sistem, geliştirme, diğer.

const { bare } = require('./describe');

const GROUPS = [
  { id: 'vscode', label: 'VS Code' },
  { id: 'dev', label: 'Geliştirme' },
  { id: 'db', label: 'Veritabanı ve servisler' },
  { id: 'container', label: 'Docker / WSL' },
  { id: 'browser', label: 'Tarayıcı' },
  { id: 'system', label: 'Sistem' },
  { id: 'app', label: 'Diğer uygulamalar' }
];

const EDITOR_NAMES = new Set(['code', 'code - insiders', 'cursor', 'windsurf', 'code-tunnel', 'code-server']);
const EDITOR_PATH = /Microsoft VS Code|[\\/]\.vscode(-server|-insiders)?[\\/]|vscode-server|[\\/]Cursor[\\/]|[\\/]Windsurf[\\/]/i;
const SHELLS = new Set(['powershell', 'pwsh', 'cmd', 'bash', 'zsh', 'sh', 'fish', 'conhost', 'windowsterminal', 'wt', 'openconsole']);
const CONTAINER_NAMES = new Set(['dockerd', 'docker-proxy', 'com.docker.backend', 'com.docker.proxy', 'docker desktop', 'wslrelay', 'wslhost', 'wslservice', 'vmmem', 'vmmemwsl', 'containerd', 'podman']);
const DEV_RUNTIMES = new Set(['node', 'nodejs', 'python', 'python3', 'pythonw', 'java', 'javaw', 'dotnet', 'deno', 'bun', 'ruby', 'php', 'go', 'cargo', 'npm', 'npx', 'pnpm', 'yarn', 'esbuild', 'vite']);
const SYSTEM_NAMES = new Set(['svchost', 'system', 'lsass', 'services', 'spoolsv', 'wininit', 'wmiprvse', 'sihost', 'dashost', 'systemd', 'sshd', 'cupsd', 'avahi-daemon', 'chronyd', 'rpcbind']);
const WIN_DIR = /^[a-z]:\\windows\\/i;

function isEditorProc(p) {
  if (!p) return false;
  return EDITOR_NAMES.has(bare(p.name)) || EDITOR_PATH.test(p.path || '') || EDITOR_PATH.test(p.cmd || '');
}

// Üst süreçlere bak: Kabuk (terminal) araya girerse dur; terminalden başlatılan sunucu "Geliştirme" kalsın.
function editorAncestor(proc, procs) {
  let cur = proc;
  for (let i = 0; i < 3 && cur && cur.ppid; i++) {
    const parent = procs[cur.ppid];
    if (!parent) return false;
    if (SHELLS.has(bare(parent.name))) return false;
    if (isEditorProc(parent)) return true;
    cur = parent;
  }
  return false;
}

/**
 * @param {object} proc    süreç kaydı
 * @param {{kind:string,cat:string}} d  describe() çıktısı
 * @param {object} procs   pid -> süreç
 * @param {boolean} prot   korumalı sistem süreci mi
 */
function groupOf(proc, d, procs, prot) {
  const name = bare(proc && proc.name);
  if (isEditorProc(proc) || editorAncestor(proc, procs || {})) return 'vscode';
  if (CONTAINER_NAMES.has(name) || d.cat === 'Konteyner') return 'container';
  if (['Veritabanı', 'Önbellek', 'Arama', 'Mesajlaşma'].includes(d.cat)) return 'db';
  if (d.cat === 'Tarayıcı') return 'browser';
  if (prot || SYSTEM_NAMES.has(name) || d.cat === 'Sistem' || WIN_DIR.test((proc && proc.path) || '')) return 'system';
  if (DEV_RUNTIMES.has(name) || d.cat === 'Web' || d.cat === 'Araç' || d.cat === 'Yapay zekâ') return 'dev';
  return 'app';
}

module.exports = { GROUPS, groupOf };
