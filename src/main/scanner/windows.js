'use strict';
// Windows tarayıcısı: PowerShell (Get-NetTCPConnection, Get-NetUDPEndpoint, Win32_Process)
// çıktısını platformdan bağımsız "ham tarama" biçimine çevirir.

const { execFile } = require('node:child_process');
const { safeEnv } = require('../actions');
const path = require('node:path');

const PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$procs = Get-CimInstance Win32_Process | Select-Object @{n='pid';e={[int]$_.ProcessId}}, @{n='ppid';e={[int]$_.ParentProcessId}}, @{n='name';e={$_.Name}}, @{n='path';e={$_.ExecutablePath}}, @{n='cmd';e={$_.CommandLine}}, @{n='created';e={ if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { $null } }}
$users = @()
if ($isAdmin) { $users = Get-Process -IncludeUserName | Select-Object @{n='pid';e={[int]$_.Id}}, @{n='user';e={$_.UserName}} }
$svcs = Get-CimInstance Win32_Service | Where-Object { $_.ProcessId -gt 0 } | Select-Object @{n='pid';e={[int]$_.ProcessId}}, @{n='name';e={$_.Name}}, @{n='display';e={$_.DisplayName}}
$tcp = Get-NetTCPConnection | Select-Object @{n='la';e={"$($_.LocalAddress)"}}, @{n='lp';e={[int]$_.LocalPort}}, @{n='ra';e={"$($_.RemoteAddress)"}}, @{n='rp';e={[int]$_.RemotePort}}, @{n='state';e={"$($_.State)"}}, @{n='pid';e={[int]$_.OwningProcess}}
$udp = Get-NetUDPEndpoint | Select-Object @{n='la';e={"$($_.LocalAddress)"}}, @{n='lp';e={[int]$_.LocalPort}}, @{n='pid';e={[int]$_.OwningProcess}}
$ex = (netsh int ipv4 show excludedportrange protocol=tcp | Out-String)
$os = (Get-CimInstance Win32_OperatingSystem).Caption
[pscustomobject]@{ isAdmin = [bool]$isAdmin; hostname = $env:COMPUTERNAME; os = $os; procs = @($procs); users = @($users); svcs = @($svcs); tcp = @($tcp); udp = @($udp); excl = $ex } | ConvertTo-Json -Depth 4 -Compress
`;

const ENCODED = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');

function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** `netsh int ipv4 show excludedportrange` çıktısından [[başlangıç, bitiş], ...] üretir (dil bağımsız). */
function parseExcludedRanges(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s*\*?\s*$/.exec(line);
    if (m) out.push([Number(m[1]), Number(m[2])]);
  }
  return out;
}

const asArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

/** PowerShell JSON'unu ham tarama biçimine çevirir (saf fonksiyon, test edilebilir). */
function normalize(json) {
  const users = new Map(asArray(json.users).map((u) => [u.pid, u.user]));
  const services = new Map();
  for (const s of asArray(json.svcs)) {
    if (!services.has(s.pid)) services.set(s.pid, []);
    services.get(s.pid).push({ name: s.name, display: s.display });
  }
  const processes = {};
  for (const p of asArray(json.procs)) {
    processes[p.pid] = {
      pid: p.pid,
      ppid: p.ppid,
      name: p.name || '',
      path: p.path || null,
      cmd: p.cmd || null,
      started: p.created || null,
      user: users.get(p.pid) || null,
      services: services.get(p.pid) || []
    };
  }
  // IPv6 bölge eki (fe80::1%17) ve bilinmeyen değerleri temizle.
  const addr = (a) => String(a || '').replace(/%.*$/, '');
  const sockets = [];
  for (const t of asArray(json.tcp)) {
    sockets.push({ proto: 'tcp', state: t.state, localAddr: addr(t.la), localPort: t.lp, remoteAddr: addr(t.ra), remotePort: t.rp, pid: t.pid });
  }
  for (const u of asArray(json.udp)) {
    sockets.push({ proto: 'udp', state: 'Listen', localAddr: addr(u.la), localPort: u.lp, remoteAddr: '', remotePort: 0, pid: u.pid });
  }
  return {
    platform: 'win32',
    isAdmin: !!json.isAdmin,
    hostname: json.hostname || '',
    osLabel: json.os || 'Windows',
    processes,
    sockets,
    excludedRanges: parseExcludedRanges(json.excl)
  };
}

function scanWindows() {
  return new Promise((resolve, reject) => {
    execFile(
      powershellPath(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED],
      { maxBuffer: 256 * 1024 * 1024, windowsHide: true, timeout: 45000, encoding: 'utf8', env: safeEnv() },
      (err, stdout) => {
        // Ham hata metni tüm komut satırını içerir; arayüze ve loglara sade bir ileti gider.
        if (err) return reject(new Error(err.killed ? 'Windows taraması zaman aşımına uğradı.' : 'Windows taraması çalıştırılamadı (PowerShell hata verdi).'));
        try {
          resolve(normalize(JSON.parse(stdout.replace(/^\uFEFF/, ''))));
        } catch (e) {
          reject(new Error('PowerShell çıktısı çözümlenemedi: ' + e.message));
        }
      }
    );
  });
}

module.exports = { scanWindows, normalize, parseExcludedRanges };
