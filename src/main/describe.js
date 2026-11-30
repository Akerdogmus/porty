'use strict';
// Bir portun "neye hizmet ettiğini" süreç adı, komut satırı ve port numarasından tahmin eder.

const bare = (n) => String(n || '').toLowerCase().replace(/\.exe$/, '');

// Süreç adına göre bilinen servisler.
const BY_NAME = {
  postgres: ['PostgreSQL', 'Veritabanı'],
  mysqld: ['MySQL / MariaDB', 'Veritabanı'],
  mariadbd: ['MariaDB', 'Veritabanı'],
  mongod: ['MongoDB', 'Veritabanı'],
  sqlservr: ['SQL Server', 'Veritabanı'],
  'redis-server': ['Redis önbellek', 'Önbellek'],
  memcached: ['Memcached önbellek', 'Önbellek'],
  nginx: ['Nginx web sunucusu', 'Web'],
  httpd: ['Apache web sunucusu', 'Web'],
  apache2: ['Apache web sunucusu', 'Web'],
  caddy: ['Caddy web sunucusu', 'Web'],
  ollama: ['Ollama yerel LLM sunucusu', 'Yapay zekâ'],
  adb: ['Android Debug Bridge', 'Araç'],
  dockerd: ['Docker motoru', 'Konteyner'],
  'com.docker.backend': ['Docker Desktop', 'Konteyner'],
  'docker-proxy': ['Docker port yönlendirmesi', 'Konteyner'],
  wslrelay: ['WSL port yönlendirmesi', 'Konteyner'],
  sshd: ['SSH sunucusu', 'Sistem'],
  code: ['VS Code', 'Araç'],
  chrome: ['Chrome', 'Tarayıcı'],
  msedge: ['Microsoft Edge', 'Tarayıcı'],
  firefox: ['Firefox', 'Tarayıcı'],
  spoolsv: ['Yazdırma biriktiricisi', 'Sistem'],
  system: ['Windows çekirdeği', 'Sistem'],
  rabbitmq: ['RabbitMQ', 'Mesajlaşma'],
  'beam.smp': ['RabbitMQ / Erlang', 'Mesajlaşma'],
  elasticsearch: ['Elasticsearch', 'Arama'],
  jupyter: ['Jupyter', 'Araç']
};

// Komut satırı ipuçları (node, python, java, dotnet...).
const BY_CMD = [
  [/next(\.js)?[\\/ ].*\b(dev|start)\b|next[\\/]dist/i, ['Next.js sunucusu', 'Web']],
  [/\bvite\b/i, ['Vite geliştirme sunucusu', 'Web']],
  [/webpack(-dev-server)?/i, ['Webpack geliştirme sunucusu', 'Web']],
  [/nest(js)?[\\/ ].*start|@nestjs/i, ['NestJS sunucusu', 'Web']],
  [/--inspect(-brk)?(=|\s)/i, ['Node.js hata ayıklayıcı', 'Araç']],
  [/uvicorn|fastapi/i, ['FastAPI (uvicorn)', 'Web']],
  [/gunicorn/i, ['Gunicorn (Python)', 'Web']],
  [/flask/i, ['Flask sunucusu', 'Web']],
  [/manage\.py\s+runserver/i, ['Django geliştirme sunucusu', 'Web']],
  [/http\.server/i, ['Python statik dosya sunucusu', 'Web']],
  [/spring|\.jar\b/i, ['Java uygulaması', 'Web']],
  [/dotnet|aspnetcore/i, ['.NET uygulaması', 'Web']],
  [/jupyter/i, ['Jupyter', 'Araç']],
  [/live-server|http-server|serve\b/i, ['Statik dosya sunucusu', 'Web']]
];

// Port numarasına göre bilinen servisler (son çare).
const BY_PORT = {
  21: ['FTP', 'Ağ'], 22: ['SSH', 'Sistem'], 25: ['SMTP', 'Ağ'], 53: ['DNS', 'Ağ'], 80: ['HTTP', 'Web'], 123: ['NTP', 'Ağ'],
  135: ['RPC Endpoint Mapper', 'Sistem'], 137: ['NetBIOS ad hizmeti', 'Sistem'], 138: ['NetBIOS datagram', 'Sistem'],
  139: ['NetBIOS oturum', 'Sistem'], 443: ['HTTPS', 'Web'], 445: ['SMB dosya paylaşımı', 'Sistem'],
  1433: ['SQL Server', 'Veritabanı'], 1900: ['SSDP keşfi', 'Sistem'], 3306: ['MySQL', 'Veritabanı'],
  3389: ['Uzak Masaüstü (RDP)', 'Sistem'], 5040: ['Windows bağlı cihazlar', 'Sistem'], 5353: ['mDNS', 'Ağ'],
  5355: ['LLMNR', 'Ağ'], 5432: ['PostgreSQL', 'Veritabanı'], 5672: ['AMQP', 'Mesajlaşma'], 6379: ['Redis', 'Önbellek'],
  7680: ['Teslim Optimizasyonu', 'Sistem'], 8080: ['HTTP (alternatif)', 'Web'], 9200: ['Elasticsearch', 'Arama'],
  27017: ['MongoDB', 'Veritabanı'], 11434: ['Ollama', 'Yapay zekâ'], 5037: ['Android Debug Bridge', 'Araç'],
  9229: ['Node.js hata ayıklayıcı', 'Araç']
};

const WEB_PORTS = new Set([80, 443, 3000, 3001, 4200, 5000, 5173, 5174, 8000, 8008, 8080, 8081, 8443, 8888, 9000]);

function windowsServiceName(cmd) {
  const m = /\s-s\s+([A-Za-z0-9_]+)/.exec(cmd || '');
  return m ? m[1] : null;
}

/**
 * @returns {{kind: string, cat: string, web: boolean}}
 */
function describe({ port, proto, proc }) {
  const name = bare(proc && proc.name);
  const cmd = (proc && proc.cmd) || '';
  let kind = null;
  let cat = null;

  const services = (proc && proc.services) || [];
  if (name === 'system') {
    const byPort = BY_PORT[port];
    kind = byPort ? byPort[0] : 'Windows çekirdeği';
    cat = 'Sistem';
  } else if (name === 'svchost') {
    const svc = windowsServiceName(cmd) || (services.length === 1 ? services[0].name : null);
    const byPort = BY_PORT[port];
    kind = byPort ? byPort[0] + (svc ? ` (${svc})` : '') : svc ? `Windows hizmeti (${svc})` : 'Windows paylaşımlı hizmet';
    cat = 'Sistem';
  } else if (BY_NAME[name]) {
    [kind, cat] = BY_NAME[name];
    if (name === 'chrome' || name === 'msedge' || name === 'firefox') {
      if (port === 5353) kind = 'mDNS dinleyicisi (' + kind + ')';
    }
  }

  if (!kind && ['node', 'python', 'python3', 'java', 'javaw', 'dotnet', 'deno', 'bun', 'ruby', 'php', 'pythonw'].includes(name)) {
    for (const [re, v] of BY_CMD) {
      if (re.test(cmd)) { [kind, cat] = v; break; }
    }
    if (!kind) { kind = { node: 'Node.js uygulaması', python: 'Python uygulaması', python3: 'Python uygulaması', java: 'Java uygulaması', javaw: 'Java uygulaması' }[name] || name + ' uygulaması'; cat = 'Uygulama'; }
  }
  if (!kind && services.length === 1) { kind = services[0].display || services[0].name; cat = 'Hizmet'; }
  if (!kind && BY_PORT[port]) [kind, cat] = BY_PORT[port];
  if (!kind) { kind = proc && proc.name ? proc.name + ' uygulaması' : 'Bilinmeyen servis'; cat = 'Uygulama'; }

  const web = proto === 'tcp' && (cat === 'Web' || WEB_PORTS.has(port));
  return { kind, cat, web };
}

module.exports = { describe, bare };
