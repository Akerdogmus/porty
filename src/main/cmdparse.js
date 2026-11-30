'use strict';
// Süreç komut satırını okunur parçalara ayırır: program, çalıştırılan dosya, anlamlı parametreler.
// Gizli görünen değerler (token, parola, anahtar...) maskelenir; bu çıktı arayüze ve asistana gider.

const MASK = '••••';
const SECRET_FLAG = /(token|secret|pass(word|wd|phrase)?|pwd|api[-_]?key|apikey|auth|cred(ential)?s?$|credential|private[-_]?key|access[-_]?key|client[-_]?secret|license[-_]?key|signing[-_]?key|encryption[-_]?key|master[-_]?key|session[-_]?(id|key)|cookie|signature|sas$|dsn$|jwt|bearer|otp$|salt$|seed$|mnemonic)/i;
// Adı gizli görünmese de değeri rastgele üretilmiş anahtara benzeyen uzun dizgiler (24+ karakter, harf ve rakam karışık).
// Yol ve adres parçaları ("/", "\", ".", ":") bu kalıba girmez; yanlışlıkla maskelenen bir özet değeri zararsızdır.
const OPAQUE_RE = /(?<![\w-])(?=[\w+=-]*\d)(?=[\w+=-]*[A-Za-z])[\w+=-]{24,}(?![\w-])/g;
const looksOpaque = (t) => {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return false; // GUID: kimlik, gizli değil
  const digits = (t.match(/\d/g) || []).length;
  const classes = (/[a-z]/.test(t) ? 1 : 0) + (/[A-Z]/.test(t) ? 1 : 0) + (digits ? 1 : 0);
  // Tümü onaltılık (özet/kimlik) ya da en az 3 karakter sınıfı ve yeterince rakam içeren dizgiler
  return /^[0-9a-fA-F]{32,}$/.test(t) || (classes >= 3 && digits >= 3) || (classes >= 2 && digits >= 6 && !/^[a-z]+[-_]?\d+$/i.test(t));
};
// Bilinen token biçimleri: değerin neresinde olursa olsun maskelenir
const TOKEN_RE = /(eyJ[\w-]{10,}(?:\.[\w-]+)*|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|sk-[\w-]{16,}|[sr]k_(?:live|test)_\w{10,}|xox[abeprs]-[\w-]{10,}|AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|npm_\w{20,})/g;
// Parolayı kısa bayrakla alan istemciler: -pPAROLA, -a PAROLA, -u kullanıcı:parola
const SECRET_SHORT = { mysql: 'p', mysqldump: 'p', mysqladmin: 'p', mariadb: 'p', mongo: 'p', mongosh: 'p', mongodump: 'p', 'redis-cli': 'a', sqlcmd: 'P', bcp: 'P', curl: 'u', sshpass: 'p' };

const INTERPRETERS = new Set(['node', 'nodejs', 'python', 'python3', 'pythonw', 'py', 'java', 'javaw', 'dotnet', 'deno', 'bun', 'ruby', 'php', 'perl', 'pwsh', 'powershell']);

// Bilinen parametrelerin sade Türkçe karşılıkları
const NOTES = {
  port: 'Dinlenecek port', p: 'Port (ya da profil)', host: 'Dinlenecek adres', hostname: 'Dinlenecek adres', H: 'Dinlenecek adres',
  listen: 'Dinlenecek adres/port', bind: 'Dinlenecek adres', b: 'Dinlenecek adres', address: 'Dinlenecek adres',
  inspect: 'Hata ayıklayıcı (debugger) portu', 'inspect-brk': 'Hata ayıklayıcı, ilk satırda durur', 'inspect-port': 'Hata ayıklayıcı portu',
  'remote-debugging-port': 'Uzaktan hata ayıklama portu', 'debug-port': 'Hata ayıklama portu',
  k: 'Hizmet grubu', s: 'Hizmet adı',
  config: 'Ayar dosyası', c: 'Ayar dosyası', conf: 'Ayar dosyası', 'config-file': 'Ayar dosyası',
  'user-data-dir': 'Kullanıcı verisi klasörü', 'extensions-dir': 'Eklenti klasörü', 'log-level': 'Günlük ayrıntısı', logLevel: 'Günlük ayrıntısı',
  m: 'Çalıştırılan Python modülü', jar: 'Çalıştırılan Java paketi', cp: 'Java sınıf yolu', classpath: 'Java sınıf yolu',
  'max-old-space-size': 'Node bellek sınırı (MB)', watch: 'Dosya değişince yeniden başlar', dev: 'Geliştirme modu', production: 'Üretim modu',
  mode: 'Çalışma modu', env: 'Ortam', 'node-env': 'Ortam', 'no-sandbox': 'Korumalı alan kapalı', headless: 'Pencere açmadan çalışır',
  type: 'Süreç rolü', 'service-name': 'Hizmet adı', 'standalone': 'Bağımsız çalışır', 'service': 'Hizmet olarak çalışır'
};

const CHROMIUM_TYPES = {
  renderer: 'Sayfa/arayüz çizim süreci', gpu: 'Grafik (GPU) süreci', 'gpu-process': 'Grafik (GPU) süreci', utility: 'Yardımcı süreç',
  zygote: 'Süreç başlatıcı', 'crashpad-handler': 'Çökme raporlayıcı', broker: 'Aracı süreç', 'ppapi': 'Eklenti süreci'
};

// Chromium/Electron tabanlı uygulamaların gürültülü teknik parametreleri
const NOISE = /^(field-trial-handle|mojo-|enable-|disable-|lang$|locale|metrics-|log-file|service-sandbox|ms-enable|use-angle|use-gl|video-capture|gpu-|renderer-|launch-time|webview|crashpad|monitor-self|js-flags|origin-trial|variations|trace-|seatbelt|first-renderer|time-ticks|noerrdialogs|start-stack|app-user-model|user-agent|dns-|network-|ignore-|ev-|auto-|autoplay|force-|num-raster|screen-info|device-scale|win32k|content-|wait-for|vscode-|app-path|standard-schemes|secure-schemes|bypasscsp|cors-schemes|fetch-schemes|service-worker|streaming-schemes|shared-files|upload-file|do-not-)/i;

function tokenize(cmd) {
  const out = [];
  let cur = '';
  let q = null;
  let has = false;
  for (const ch of String(cmd || '')) {
    if (q) {
      if (ch === q) q = null; else cur += ch;
    } else if (ch === '"' || ch === "'") {
      q = ch; has = true;
    } else if (/\s/.test(ch)) {
      if (cur || has) { out.push(cur); cur = ''; has = false; }
    } else cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
const stripExe = (n) => n.replace(/\.(exe|cmd|bat|com)$/i, '');
const dirOf = (p) => {
  const m = /^(.*)[\\/][^\\/]*$/.exec(p || '');
  return m ? m[1] : '';
};

/** Bir değerin içindeki gizli görünen parçaları maskeler (elden gelen en iyi çaba; kusursuz değildir). */
function scrub(value) {
  let v = String(value);
  // ANAHTAR=değer (ortam değişkeni biçimi): DB_PASSWORD=..., API_KEY=...
  const kv = /^([A-Za-z_][\w.-]*)=(.+)$/.exec(v);
  if (kv && SECRET_FLAG.test(kv[1])) return `${kv[1]}=${MASK}`;
  // Başlıklar: "Authorization: Bearer ...", "X-Api-Key: ..."
  v = v.replace(/((?:proxy-)?authorization|x-api-key|api-key|x-auth-token|cookie)(\s*:\s*).+/i, `$1$2${MASK}`);
  v = v.replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{6,}/gi, `$1 ${MASK}`);
  // kullanıcı:parola@host (parolada @ olsa da son @'e kadar)
  v = v.replace(/(\/\/[^:/@\s]+:)[^\s/]*@/g, `$1${MASK}@`);
  // URL sorgu parametreleri: ?token=..., &api_key=...
  v = v.replace(/([?&;][\w.-]*(?:token|key|secret|sig|signature|pass(?:word|wd)?|pwd|auth|credential)[\w.-]*=)[^&\s;#]*/gi, `$1${MASK}`);
  // Bağlantı dizgileri: Password=...; Pwd=...
  v = v.replace(/\b((?:password|pwd)\s*=\s*)[^;\s"']+/gi, `$1${MASK}`);
  v = v.replace(TOKEN_RE, MASK);
  return v.replace(OPAQUE_RE, (t) => (looksOpaque(t) ? MASK : t));
}

function maskValue(name, value) {
  if (value == null || value === '') return value;
  if (SECRET_FLAG.test(name)) return MASK;
  return scrub(value);
}

/**
 * @param {string} cmd   ham komut satırı
 * @param {string} name  süreç adı
 * @param {{name:string,display?:string}[]} [services]  Windows'ta sürecin barındırdığı hizmetler
 */
function parseCommand(cmd, name, services) {
  const prog = stripExe(base(name || ''));
  const out = { raw: '', program: prog, programPath: '', script: '', scriptDir: '', params: [], hidden: 0, summary: '', role: '' };
  const tokens = tokenize(cmd);
  if (!tokens.length) {
    out.summary = services && services.length ? hizmetOzeti(services) : '';
    return out;
  }

  const exe = tokens[0];
  out.programPath = /[\\/]/.test(exe) ? exe : '';
  const exeName = stripExe(base(exe)).toLowerCase();
  const rest = tokens.slice(1);

  // Parametreleri çöz (maskeleyerek)
  const parsed = [];
  let script = '';
  const maskedTokens = [exe];
  const shortSecret = SECRET_SHORT[exeName];
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i];
    // Parolayı kısa bayrakla alan istemciler (mysql -pX, redis-cli -a X, curl -u kullanıcı:X)
    if (shortSecret && t.startsWith('-' + shortSecret) && !t.startsWith('--')) {
      const attached = t.slice(2);
      const hideUser = (v) => (shortSecret === 'u' && v.includes(':') ? v.slice(0, v.indexOf(':') + 1) + MASK : MASK);
      if (attached) { maskedTokens.push('-' + shortSecret + hideUser(attached)); }
      else if (i + 1 < rest.length && !rest[i + 1].startsWith('-')) { maskedTokens.push(t, hideUser(rest[i + 1])); i++; }
      else maskedTokens.push(t);
      parsed.push({ name: '-' + shortSecret, key: shortSecret, value: MASK, note: 'Parola / kimlik bilgisi (gizlendi)' });
      continue;
    }
    const m = /^(--?|\/)([A-Za-z0-9][\w.-]*)(?:[=:](.*))?$/.exec(t);
    if (m && !/^[A-Za-z]:[\\/]/.test(t)) {
      const flag = m[2];
      let value = m[3];
      let consumed = false;
      // "--port 3000" ya da "-s Dnscache" biçimi: bilinen bayrakların sonraki jetonunu değer say
      if (value === undefined && i + 1 < rest.length && !/^(--?|\/)[A-Za-z]/.test(rest[i + 1]) && (NOTES[flag] || SECRET_FLAG.test(flag)) && !['watch', 'dev', 'production', 'headless', 'inspect', 'no-sandbox', 'standalone', 'service'].includes(flag)) {
        value = rest[i + 1];
        consumed = true;
      }
      const shown = maskValue(flag, value);
      parsed.push({ name: (m[1] === '--' ? '--' : m[1] === '/' ? '/' : '-') + flag, key: flag, value: shown === undefined ? '' : shown, note: NOTES[flag] || '' });
      maskedTokens.push(m[0].includes('=') || m[0].includes(':') ? `${m[1]}${flag}=${shown}` : t);
      if (consumed) { maskedTokens.push(shown); i++; }
    } else {
      if (!script && INTERPRETERS.has(exeName) && !(parsed.length && parsed[parsed.length - 1].key === 'm' && !parsed[parsed.length - 1].value)) script = t;
      // Tırnaksız yazılmış "Bearer <token>" / "Basic <token>": bir sonraki parça gizlidir
      maskedTokens.push(i > 0 && /^(Bearer|Basic)$/i.test(rest[i - 1]) ? MASK : maskValue('', t));
    }
  }
  out.raw = maskedTokens.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' ');

  // Python -m modül, java -jar paket
  const mod = parsed.find((p) => p.key === 'm' && p.value);
  const jar = parsed.find((p) => p.key === 'jar' && p.value);
  if (mod) { out.script = mod.value; out.role = 'modül'; }
  else if (jar) { out.script = jar.value; out.role = 'paket'; }
  else if (script) {
    out.script = script;
    out.scriptDir = /[\\/]/.test(script) ? dirOf(script) : '';
    out.role = 'dosya';
  }

  // Chromium/Electron yardımcı süreçleri
  const typeFlag = parsed.find((p) => p.key === 'type');
  const isChromium = !!typeFlag || parsed.some((p) => p.key === 'field-trial-handle' || p.key === 'mojo-platform-channel-handle');
  if (typeFlag) out.role = CHROMIUM_TYPES[typeFlag.value] || 'Yardımcı süreç (' + typeFlag.value + ')';
  else if (isChromium) out.role = 'Ana süreç';

  // Önemli / gürültü ayrımı
  for (const p of parsed) {
    const noisy = NOISE.test(p.key) || (isChromium && !p.note);
    p.important = !noisy;
  }
  out.params = parsed.filter((p) => p.important);
  out.hidden = parsed.length - out.params.length;

  // Windows paylaşımlı hizmet kabı
  const k = parsed.find((p) => p.key === 'k');
  const s = parsed.find((p) => p.key === 's');
  if (exeName === 'svchost') {
    const svc = (services && services.length) ? hizmetOzeti(services) : s && s.value ? `Hizmet: ${s.value}` : '';
    out.summary = `Windows'un paylaşımlı hizmet kabı${k && k.value ? ` (grup: ${k.value})` : ''}. ${svc}`.trim();
    return out;
  }

  out.summary = ozet(prog, out, isChromium);
  return out;
}

function hizmetOzeti(services) {
  const list = services.slice(0, 3).map((x) => x.display || x.name).join(', ');
  return `Barındırdığı hizmet${services.length > 1 ? 'ler' : ''}: ${list}${services.length > 3 ? ` +${services.length - 3}` : ''}`;
}

function ozet(prog, o, isChromium) {
  const p = prog.toLowerCase();
  const port = o.params.find((x) => ['port', 'p', 'listen', 'inspect', 'inspect-port', 'remote-debugging-port'].includes(x.key) && x.value);
  const portTxt = port ? ` ${port.value} portunda` : '';
  if (isChromium && o.role) return `${prog} uygulamasının arka plan süreci: ${o.role.charAt(0).toLocaleLowerCase('tr')}${o.role.slice(1)}.`;
  if (o.script) {
    const file = base(o.script) || o.script;
    const where = o.scriptDir ? ` (klasör: ${o.scriptDir})` : '';
    if (o.role === 'modül') return `${prog} ile "${o.script}" modülünü çalıştırıyor${portTxt}.`;
    if (o.role === 'paket') return `Java ile "${file}" paketini çalıştırıyor${portTxt}.`;
    return `${prog} ile "${file}" dosyasını çalıştırıyor${where}${portTxt}.`;
  }
  if (INTERPRETERS.has(p)) return `${prog} çalışıyor; açık bir dosya belirtilmemiş (etkileşimli ya da gömülü olabilir).`;
  if (o.params.length) return `${prog} ${o.params.length} parametreyle çalışıyor${portTxt}.`;
  return o.raw ? `${prog} parametresiz başlatılmış.` : '';
}

module.exports = { parseCommand, tokenize, maskValue, MASK };
