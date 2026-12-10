'use strict';
// Kullanıcının tetiklediği işlemler: süreç sonlandırma, port yoklama, güvenli URL açma.

const net = require('node:net');
const path = require('node:path');
const { execFile } = require('node:child_process');

/** Windows sistem araçları her zaman System32'den, mutlak yolla çalıştırılır (çalışma klasörüne bırakılmış sahte .exe çalışmasın). */
const WINDIR = process.env.SystemRoot || 'C:\\Windows';
// Windows yolları her platformda Windows kurallarıyla kurulur (testler Linux'ta da aynı sonucu versin)
const sys32 = (name) => path.win32.join(WINDIR, 'System32', name);
const safeCwd = () => (process.platform === 'win32' ? path.win32.join(WINDIR, 'System32') : '/');

// Porty'nin başlattığı araçların (PowerShell, taskkill, ssh, docker, ollama) hiçbiri kullanıcının ortamındaki
// API anahtarlarına ya da parolalara ihtiyaç duymaz. Adı gizli bilgiye benzeyen değişkenler alt süreçlere aktarılmaz.
// Uzun, açık sözcükler adın neresinde olursa olsun (PGPASSWORD, GITHUBTOKEN); kısa ve çok anlamlı olanlar yalnızca
// ayrı bir parça olarak (API_KEY, MY_AUTH) eşleşir ki KEYBOARD ya da SESSIONNAME gibi adlar etkilenmesin.
const SECRET_ENV = /PASSWORD|PASSWD|SECRET|TOKEN|APIKEY|CREDENTIAL|(^|_)(KEY|KEYS|PASS|PWD|AUTH|COOKIE|SESSION|PRIVATE|DSN)(_|$)/i;
const KEEP_ENV = /^(SSH_AUTH_SOCK|SSH_AGENT_PID|XAUTHORITY|PWD|OLDPWD)$/i; // ssh-agent soketi, X oturumu, çalışma klasörü: gizli değer değil

/** process.env'in gizli görünen değişkenlerden arındırılmış kopyası (+ isteğe bağlı eklemeler). */
function safeEnv(extra = {}, source = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(source)) if (KEEP_ENV.test(k) || !SECRET_ENV.test(k)) out[k] = v;
  return { ...out, ...extra };
}

/** Hata metinlerinde anahtar/token görünümlü parçaları gizler (sağlayıcı yanıtı arayüze yansıtılmadan önce). */
function redact(text) {
  return String(text == null ? '' : text)
    .replace(/sk-ant-[A-Za-z0-9_-]{6,}/g, 'sk-ant-••••')
    .replace(/\b(sk-|gh[pousr]_|github_pat_|xox[abeprs]-|AKIA|AIza|npm_)[A-Za-z0-9_-]{12,}/g, '$1••••')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 ••••')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]{10,}/g, '••••');
}

/** Kapatılmaması gereken PID'ler: Porty'nin kendisi ve üst süreçleri. */
function selfPids(processes) {
  const set = new Set([process.pid]);
  let pid = process.pid;
  for (let i = 0; i < 10; i++) {
    const p = processes && processes[pid];
    if (!p || !p.ppid || set.has(p.ppid)) break;
    set.add(p.ppid);
    pid = p.ppid;
  }
  return set;
}

/** Çıkış kodunu döndürür (-1: çalıştırılamadı ya da zaman aşımı). */
function runCode(file, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout, encoding: 'utf8', cwd: safeCwd(), env: safeEnv() }, (err) => {
      if (!err) return resolve(0);
      resolve(Number.isInteger(err.code) ? err.code : -1);
    });
  });
}

const psPath = () => sys32(path.win32.join('WindowsPowerShell', 'v1.0', 'powershell.exe'));
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;
const psEncode = (script) => Buffer.from(script, 'utf16le').toString('base64');
const STARTED_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,7})?Z$/;

// Çıkış kodları: doğrulama ve sonlandırma aynı süreçte yapılır
const EXIT = { OK: 0, DENIED: 1, GONE: 3, CHANGED: 4, UAC: 5 };

/**
 * Windows: PID'in hâlâ aynı süreç olduğunu (başlangıç zamanı) doğrulayıp HEMEN ardından sonlandıran betik.
 * Doğrulama ile sonlandırma arasında başka bir sürecin aynı PID'i alabileceği pencere milisaniyelere iner.
 * İçine yalnızca doğrulanmış değerler gömülür: tam sayı PID ve biçimi denetlenmiş zaman damgası.
 */
function winKillScript(pid, started) {
  if (!Number.isInteger(pid) || pid <= 4) throw new Error('Geçersiz PID');
  if (started && !STARTED_RE.test(started)) throw new Error('Geçersiz başlangıç zamanı');
  return [
    `$ErrorActionPreference = 'Stop'`,
    `try { $p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" } catch { exit ${EXIT.DENIED} }`,
    `if (-not $p) { exit ${EXIT.GONE} }`,
    `$c = if ($p.CreationDate) { $p.CreationDate.ToUniversalTime().ToString('o') } else { '' }`,
    started ? `if ($c -ne ${psQuote(started)}) { exit ${EXIT.CHANGED} }` : '',
    `$ErrorActionPreference = 'Continue'`,
    `& ${psQuote(sys32('taskkill.exe'))} /PID ${pid} /T /F *> $null`,
    `if ($LASTEXITCODE -eq 0) { exit ${EXIT.OK} }`,
    `if ($LASTEXITCODE -eq 128) { exit ${EXIT.GONE} }`,
    `exit ${EXIT.DENIED}`
  ].filter(Boolean).join('\n');
}

/** Yukarıdaki betiği yönetici izniyle (UAC) bir kez çalıştıran dış betik. Yükseltilen tek şey System32'deki PowerShell'dir. */
function winElevateScript(innerScript) {
  return [
    `try {`,
    `  $p = Start-Process -FilePath ${psQuote(psPath())} -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand',${psQuote(psEncode(innerScript))} -WorkingDirectory ${psQuote(safeCwd())} -Verb RunAs -WindowStyle Hidden -Wait -PassThru`,
    `  exit $p.ExitCode`,
    `} catch { exit ${EXIT.UAC} }`
  ].join('\n');
}

/** Linux: /proc/<pid>/stat içindeki başlangıç sayacı (PID yeniden kullanımına karşı kimlik). */
function linuxStartTicks(pid, readFile = require('node:fs').readFileSync) {
  try {
    const stat = readFile(`/proc/${pid}/stat`, 'utf8');
    const t = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    return /^\d+$/.test(t) ? t : null;
  } catch {
    return null;
  }
}

/** Linux'ta yönetici izniyle (polkit) tek seferlik sonlandırma: kimlik denetimi yükseltilmiş kabukta yinelenir. */
function linuxElevateArgs(pid, ticks) {
  if (!Number.isInteger(pid) || pid <= 1 || !/^\d+$/.test(String(ticks))) throw new Error('Geçersiz süreç kimliği');
  const sh = `t=$(sed 's/.*) //' /proc/${pid}/stat 2>/dev/null | cut -d' ' -f20); [ -n "$t" ] || exit ${EXIT.GONE}; [ "$t" = "${ticks}" ] || exit ${EXIT.CHANGED}; kill -TERM ${pid} || exit ${EXIT.DENIED}`;
  return ['/bin/sh', '-c', sh];
}

const KILL_ERRORS = {
  [EXIT.GONE]: 'Süreç artık çalışmıyor.',
  [EXIT.CHANGED]: 'Süreç değişmiş görünüyor (PID yeniden kullanılmış olabilir). Listeyi yenile.',
  [EXIT.UAC]: 'Yönetici izni verilmedi.'
};

/**
 * Süreci sonlandırır. `expected` ile PID yeniden kullanımına karşı doğrulama yapılır:
 * kapatılmak istenen süreç hâlâ aynı ad ve başlangıç zamanına sahip olmalıdır; bu denetim
 * sonlandırmayla aynı adımda bir kez daha yapılır.
 * `elevate` yalnızca bu tek işlem için yönetici izni ister; Porty'nin kendisi yükseltilmez.
 */
async function killProcess({ pid, expected, current, elevate = false, runImpl = runCode }) {
  if (!Number.isInteger(pid) || pid <= 4) return { ok: false, error: 'Bu süreç korumalı.' };
  if (!current) return { ok: false, error: KILL_ERRORS[EXIT.GONE] };
  if (current.name !== expected.name || (expected.started && current.started !== expected.started)) {
    return { ok: false, error: KILL_ERRORS[EXIT.CHANGED] };
  }
  const done = (code) => {
    if (code === EXIT.OK) return { ok: true };
    if (code === EXIT.DENIED && !elevate) return { ok: false, needsAdmin: true, error: 'Bu süreci kapatmak için yönetici izni gerekiyor.' };
    return { ok: false, error: KILL_ERRORS[code] || (elevate ? 'Yönetici izniyle de sonlandırılamadı.' : 'Süreç sonlandırılamadı.') };
  };

  if (process.platform === 'win32') {
    let inner;
    try { inner = winKillScript(pid, expected.started || ''); } catch (e) { return { ok: false, error: e.message }; }
    const script = elevate ? winElevateScript(inner) : inner;
    return done(await runImpl(psPath(), ['-NoProfile', '-NonInteractive', '-EncodedCommand', psEncode(script)], elevate ? 120000 : 20000));
  }

  // Linux: kimliği sonlandırmadan hemen önce bir kez daha oku
  const ticks = linuxStartTicks(pid);
  if (!ticks) return { ok: false, error: KILL_ERRORS[EXIT.GONE] };
  if (elevate) {
    const pkexec = ['/usr/bin/pkexec', '/bin/pkexec'].find((p) => require('node:fs').existsSync(p));
    if (!pkexec) return { ok: false, error: 'Yönetici izni istenemedi (pkexec bulunamadı). Süreci elle kapat: sudo kill ' + pid };
    let args;
    try { args = linuxElevateArgs(pid, ticks); } catch (e) { return { ok: false, error: e.message }; }
    const code = await runImpl(pkexec, args, 120000);
    return done(code === 126 || code === 127 ? EXIT.UAC : code); // 126/127: polkit izni verilmedi
  }
  try {
    if (linuxStartTicks(pid) !== ticks) return { ok: false, error: KILL_ERRORS[EXIT.CHANGED] };
    process.kill(pid, 'SIGTERM');
    return { ok: true };
  } catch (e) {
    return done(e.code === 'EPERM' ? EXIT.DENIED : e.code === 'ESRCH' ? EXIT.GONE : -1);
  }
}

/** Bir portun gerçekten bağlanabilir olup olmadığını dener: 'free' | 'busy' | 'denied'. */
function probePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', (e) => resolve(e.code === 'EADDRINUSE' ? 'busy' : e.code === 'EACCES' ? 'denied' : 'denied'));
    srv.once('listening', () => srv.close(() => resolve('free')));
    srv.listen({ port, host: '127.0.0.1', exclusive: true });
  });
}

async function probePorts(ports) {
  const list = [...new Set(ports)].filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535).slice(0, 200);
  const out = {};
  for (const p of list) out[p] = await probePort(p);
  return out;
}

/** Yalnızca yerel http/https adreslerinin tarayıcıda açılmasına izin verir. */
function safeLocalUrl(url) {
  const m = /^https?:\/\/(localhost|127\.0\.0\.1):(\d{1,5})(\/[^\s]*)?$/.exec(String(url));
  if (!m) return null;
  const port = Number(m[2]);
  return port >= 1 && port <= 65535 ? url : null;
}

module.exports = { killProcess, probePort, probePorts, safeLocalUrl, selfPids, sys32, safeCwd, safeEnv, redact, winKillScript, winElevateScript, linuxElevateArgs, linuxStartTicks, EXIT };
