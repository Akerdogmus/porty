'use strict';
// Uzak Linux sunucu taraması: sistemdeki OpenSSH istemcisiyle bağlanır, sunucuda SABİT bir salt-okunur betik
// çalıştırır ve çıktısını yerel Linux taramasıyla aynı biçime çevirir.
// Porty parola ya da anahtar tutmaz: kimlik doğrulama tümüyle kullanıcının ssh ayarlarına (anahtar, ssh-agent,
// ~/.ssh/config) bırakılır. BatchMode açık olduğu için ssh hiçbir zaman parola sormaz.
// Sunucudan gelen her şey güvenilmeyen veridir: yalnızca metin olarak ayrıştırılır.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseSs } = require('./scanner/linux');
const { safeCwd, safeEnv } = require('./actions');

// kullanıcı@sunucu ya da ~/.ssh/config takma adı. "-" ile başlayamaz (ssh seçeneği gibi yorumlanmasın).
const TARGET_RE = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,63}@)?[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const MAX_OUTPUT = 24 * 1024 * 1024;

function validTarget(t) {
  return typeof t === 'string' && t.length <= 320 && TARGET_RE.test(t);
}
const validPort = (p) => p == null || p === '' || (Number.isInteger(p) && p >= 1 && p <= 65535);

function sshPath() {
  const list = process.platform === 'win32'
    ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')]
    : ['/usr/bin/ssh', '/bin/ssh', '/usr/local/bin/ssh'];
  return list.find((p) => fs.existsSync(p)) || null;
}

// Sunucuda çalışan betik: yalnızca okur (ss, /proc, /etc/os-release, /etc/passwd). Hiçbir değişken gömülmez.
const SCAN_SCRIPT = `export LC_ALL=C
echo '@@PORTY:HOST'; hostname 2>/dev/null || cat /proc/sys/kernel/hostname
echo '@@PORTY:OS'; grep '^PRETTY_NAME' /etc/os-release 2>/dev/null
echo '@@PORTY:UID'; id -u
echo '@@PORTY:HZ'; getconf CLK_TCK 2>/dev/null
echo '@@PORTY:BOOT'; grep '^btime' /proc/stat
echo '@@PORTY:ADDR'; (ip -o addr show 2>/dev/null || true) | awk '{print $4}'
echo '@@PORTY:PASSWD'; cut -d: -f1,3 /etc/passwd 2>/dev/null
echo '@@PORTY:SS'; ss -H -tunap 2>/dev/null || echo '@@NOSS'
echo '@@PORTY:PROC'
for d in /proc/[0-9]*; do
  [ -r "$d/stat" ] || continue
  echo "@@P \${d#/proc/}"
  cat "$d/stat" 2>/dev/null; echo
  printf '@@C '; tr '\\000' ' ' < "$d/cmdline" 2>/dev/null; echo
  printf '@@E '; readlink "$d/exe" 2>/dev/null; echo
  printf '@@U '; awk '/^Uid:/{print $2}' "$d/status" 2>/dev/null; echo
done
echo '@@PORTY:END'
`;

/** ssh ile sunucuda \`sh\` çalıştırır, betiği standart girdiden verir. */
function runRemote(host, script, { timeout = 25000, spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    if (!host || !validTarget(host.target) || !validPort(host.port)) return reject(new Error('Geçersiz sunucu adresi.'));
    const ssh = sshPath();
    if (!ssh) return reject(new Error('Bu bilgisayarda OpenSSH istemcisi (ssh) bulunamadı.'));
    const args = [
      '-T',
      '-o', 'BatchMode=yes', // asla parola sorma
      '-o', 'ConnectTimeout=8',
      '-o', 'ServerAliveInterval=5',
      '-o', 'ServerAliveCountMax=2',
      '-o', 'ClearAllForwardings=yes', // config'deki port yönlendirmeleri bu bağlantıda açılmasın
      '-o', 'ForwardAgent=no',
      '-o', 'ForwardX11=no',
      '-o', 'PermitLocalCommand=no',
      '-o', 'RemoteCommand=none'
    ];
    if (host.port) args.push('-p', String(host.port));
    args.push('--', host.target, 'sh');
    const child = spawnImpl(ssh, args, { windowsHide: true, cwd: safeCwd(), env: safeEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(t); fn(v); } };
    const t = setTimeout(() => { try { child.kill(); } catch { /* bitti */ } finish(reject, new Error('Sunucu zamanında yanıt vermedi.')); }, timeout);
    child.stdout.on('data', (c) => { out += c; if (out.length > MAX_OUTPUT) { try { child.kill(); } catch { /* bitti */ } finish(reject, new Error('Sunucu çıktısı beklenenden büyük.')); } });
    child.stderr.on('data', (c) => { if (err.length < 4000) err += c; });
    child.on('error', (e) => finish(reject, new Error('ssh çalıştırılamadı: ' + e.message)));
    child.on('close', (code) => {
      if (code === 0) return finish(resolve, { code, out });
      if (code !== 255) return finish(resolve, { code, out }); // betiğin kendi çıkış kodu
      finish(reject, new Error(sshError(err, host.target)));
    });
    child.stdin.on('error', () => { /* bağlantı kurulamadıysa boru kapanır */ });
    child.stdin.end(script);
  });
}

function sshError(stderr, target) {
  const s = String(stderr);
  if (/host key verification failed|no matching host key|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(s)) return `Sunucu anahtarı doğrulanamadı. Önce bir terminalde "ssh ${target}" ile bağlanıp anahtarı onayla.`;
  if (/permission denied/i.test(s)) return 'Kimlik doğrulanamadı. Porty parola sormaz: SSH anahtarı ya da ssh-agent kullanılmalı.';
  if (/could not resolve hostname/i.test(s)) return 'Sunucu adı çözülemedi.';
  if (/timed out|connection refused|no route to host|network is unreachable/i.test(s)) return 'Sunucuya ulaşılamadı (bağlantı reddedildi ya da zaman aşımı).';
  return 'SSH bağlantısı kurulamadı.';
}

/** Betik çıktısını yerel taramanın ürettiği ham yapıya çevirir. */
function parseRemote(text) {
  const sections = {};
  let cur = null;
  for (const line of String(text).split('\n')) {
    const m = /^@@PORTY:([A-Z]+)\s*$/.exec(line.replace(/\r$/, ''));
    if (m) { cur = m[1]; sections[cur] = []; continue; }
    if (cur) sections[cur].push(line.replace(/\r$/, ''));
  }
  if (!('END' in sections)) throw new Error('Sunucudan eksik yanıt geldi (bağlantı kesilmiş olabilir).');
  const first = (k) => ((sections[k] || []).find((l) => l.trim()) || '').trim();
  if ((sections.SS || []).some((l) => l.trim() === '@@NOSS')) throw new Error('Sunucuda "ss" komutu yok (iproute2 kurulu olmalı).');

  const hz = Number(first('HZ')) > 0 ? Number(first('HZ')) : 100;
  const bootM = /^btime\s+(\d+)/.exec(first('BOOT'));
  const boot = bootM ? Number(bootM[1]) * 1000 : null;
  const users = new Map();
  for (const l of sections.PASSWD || []) { const f = l.split(':'); if (f.length === 2 && /^\d+$/.test(f[1])) users.set(Number(f[1]), f[0].slice(0, 64)); }

  const processes = {};
  let p = null;
  let field = '';
  for (const line of sections.PROC || []) {
    const pm = /^@@P (\d+)$/.exec(line);
    if (pm) { p = { pid: Number(pm[1]), stat: '', cmd: '', exe: '', uid: '' }; processes[p.pid] = p; field = 'stat'; continue; }
    if (!p) continue;
    if (line.startsWith('@@C ')) { p.cmd = line.slice(4); field = 'cmd'; continue; }
    if (line.startsWith('@@E ')) { p.exe = line.slice(4); field = ''; continue; }
    if (line.startsWith('@@U ')) { p.uid = line.slice(4).trim(); field = ''; continue; }
    if (field === 'stat' && line.trim() && !p.stat) p.stat = line;
    else if (field === 'cmd' && line.trim()) p.cmd += ' ' + line; // komut satırında satır sonu varsa
  }
  for (const pid of Object.keys(processes)) {
    const r = processes[pid];
    const close = r.stat.lastIndexOf(')');
    const open = r.stat.indexOf('(');
    if (close < 0 || open < 0) { delete processes[pid]; continue; }
    const rest = r.stat.slice(close + 2).split(' ');
    const ticks = /^\d+$/.test(rest[19] || '') ? rest[19] : null;
    processes[pid] = {
      pid: r.pid,
      ppid: Number(rest[1]) || 0,
      name: r.stat.slice(open + 1, close).slice(0, 64),
      path: r.exe.trim() ? r.exe.trim().slice(0, 1024) : null,
      cmd: r.cmd.trim() ? r.cmd.trim().slice(0, 8192) : null,
      started: boot && ticks ? new Date(boot + (Number(ticks) / hz) * 1000).toISOString() : null,
      ticks,
      user: /^\d+$/.test(r.uid) ? users.get(Number(r.uid)) || r.uid : null,
      services: []
    };
  }

  const addrs = new Set(['127.0.0.1', '::1', '0.0.0.0', '::']);
  for (const l of sections.ADDR || []) { const a = l.trim().split('/')[0]; if (/^[0-9a-fA-F.:]{2,45}$/.test(a)) addrs.add(a); }
  const osM = /^PRETTY_NAME="?([^"]+)"?/.exec(first('OS'));
  return {
    platform: 'linux',
    isAdmin: first('UID') === '0',
    hostname: first('HOST').slice(0, 80) || '?',
    osLabel: osM ? osM[1].slice(0, 80) : 'Linux',
    processes,
    sockets: parseSs((sections.SS || []).join('\n')),
    excludedRanges: [],
    localAddrs: [...addrs],
    scannedAt: Date.now()
  };
}

async function scanRemote(host, opts) {
  const { out } = await runRemote(host, SCAN_SCRIPT, opts);
  return parseRemote(out);
}

/** Sunucudaki süreci sonlandırır: kimlik (başlangıç sayacı) aynı kabukta yeniden doğrulanır. sudo kullanılmaz. */
async function killRemote(host, pid, ticks, opts) {
  if (!Number.isInteger(pid) || pid <= 1 || !/^\d+$/.test(String(ticks))) return { ok: false, error: 'Geçersiz süreç kimliği.' };
  const script = `t=$(sed 's/.*) //' /proc/${pid}/stat 2>/dev/null | cut -d' ' -f20)\n[ -n "$t" ] || exit 3\n[ "$t" = "${ticks}" ] || exit 4\nkill -TERM ${pid} 2>/dev/null || exit 1\n`;
  let r;
  try { r = await runRemote(host, script, { timeout: 15000, ...(opts || {}) }); } catch (e) { return { ok: false, error: e.message }; }
  if (r.code === 0) return { ok: true };
  const msg = { 3: 'Süreç artık çalışmıyor.', 4: 'Süreç değişmiş görünüyor (PID yeniden kullanılmış olabilir). Listeyi yenile.', 1: 'Sunucuda bu süreci kapatma yetkin yok. Sunucuda elle kapat: sudo kill ' + pid };
  return { ok: false, error: msg[r.code] || 'Süreç sonlandırılamadı.' };
}

module.exports = { scanRemote, killRemote, parseRemote, runRemote, validTarget, validPort, sshPath, sshError, SCAN_SCRIPT, TARGET_RE };
