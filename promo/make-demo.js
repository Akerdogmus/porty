'use strict';
// Tanıtım videosu için örnek tarama üretir: node promo/make-demo.js > promo/demo-scan.json
const started = '2026-11-12T08:30:00Z';
const U = 'C:\\Users\\dev';
const procs = {};
const P = (pid, name, extra = {}) => { procs[pid] = { pid, ppid: 1, name, path: null, cmd: null, started, user: 'dev', services: [], ...extra }; };
const sockets = [];
const L = (lp, pid, addr = '127.0.0.1', proto = 'tcp') => sockets.push({ proto, state: 'Listen', localAddr: addr, localPort: lp, remoteAddr: addr.includes(':') ? '::' : '0.0.0.0', remotePort: 0, pid });
let eph = 52100;
// yerel bağlantı: istemci ve sunucu tarafı
const C = (fromPid, toPort, toPid) => {
  const p = eph++;
  sockets.push({ proto: 'tcp', state: 'Established', localAddr: '127.0.0.1', localPort: p, remoteAddr: '127.0.0.1', remotePort: toPort, pid: fromPid });
  sockets.push({ proto: 'tcp', state: 'Established', localAddr: '127.0.0.1', localPort: toPort, remoteAddr: '127.0.0.1', remotePort: p, pid: toPid });
};
const X = (fromPid, ip, port) => sockets.push({ proto: 'tcp', state: 'Established', localAddr: '192.168.1.24', localPort: eph++, remoteAddr: ip, remotePort: port, pid: fromPid });

P(4, 'System', { user: 'SYSTEM' });
P(900, 'svchost.exe', { user: 'SYSTEM', path: 'C:\\Windows\\System32\\svchost.exe', cmd: 'C:\\Windows\\System32\\svchost.exe -k RPCSS -p', services: ['RpcSs'] });
P(1200, 'spoolsv.exe', { user: 'SYSTEM', path: 'C:\\Windows\\System32\\spoolsv.exe', cmd: 'C:\\Windows\\System32\\spoolsv.exe' });
P(2000, 'powershell.exe', { path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', cmd: 'powershell.exe' });
P(3000, 'node.exe', { ppid: 2000, path: 'C:\\Program Files\\nodejs\\node.exe', cmd: `"C:\\Program Files\\nodejs\\node.exe" ${U}\\projects\\shop-web\\node_modules\\next\\dist\\bin\\next dev -p 3000` });
P(3100, 'node.exe', { ppid: 2000, path: 'C:\\Program Files\\nodejs\\node.exe', cmd: `"C:\\Program Files\\nodejs\\node.exe" ${U}\\projects\\admin-panel\\node_modules\\vite\\bin\\vite.js --port 5173` });
P(3200, 'node.exe', { ppid: 2000, path: 'C:\\Program Files\\nodejs\\node.exe', cmd: `"C:\\Program Files\\nodejs\\node.exe" ${U}\\projects\\shop-api\\server.js --port 8080` });
P(3300, 'python.exe', { ppid: 2000, path: `${U}\\AppData\\Local\\Programs\\Python\\Python312\\python.exe`, cmd: 'python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload' });
P(4000, 'postgres.exe', { path: 'C:\\Program Files\\PostgreSQL\\16\\bin\\postgres.exe', cmd: '"C:\\Program Files\\PostgreSQL\\16\\bin\\postgres.exe" -D "C:\\Program Files\\PostgreSQL\\16\\data"' });
P(4100, 'redis-server.exe', { path: 'C:\\Program Files\\Redis\\redis-server.exe', cmd: 'redis-server.exe --port 6379' });
P(4200, 'mongod.exe', { path: 'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe', cmd: 'mongod.exe --dbpath C:\\data\\db --port 27017' });
P(4300, 'ollama.exe', { path: `${U}\\AppData\\Local\\Programs\\Ollama\\ollama.exe`, cmd: 'ollama.exe serve' });
P(5000, 'com.docker.backend.exe', { path: 'C:\\Program Files\\Docker\\Docker\\resources\\com.docker.backend.exe', cmd: 'com.docker.backend.exe -addr unix:////./pipe/dockerBackendApiServer' });
P(6000, 'Code.exe', { path: `${U}\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe`, cmd: `"${U}\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe"` });
P(6010, 'Code.exe', { ppid: 6000, path: `${U}\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe`, cmd: `"${U}\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe" --type=utility --utility-sub-type=node.mojom.NodeService --inspect-port=0` });
P(7000, 'chrome.exe', { path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', cmd: '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"' });

// Dinleyenler
L(135, 900, '0.0.0.0'); L(445, 4, '0.0.0.0'); L(139, 4, '192.168.1.24'); L(49667, 1200, '0.0.0.0');
L(5353, 7000, '0.0.0.0', 'udp');
L(3000, 3000); L(5173, 3100); L(8080, 3200, '0.0.0.0'); L(8000, 3300, '0.0.0.0');
L(5432, 4000); L(5432, 4000, '::1'); L(6379, 4100); L(27017, 4200, '0.0.0.0'); L(11434, 4300);
L(5672, 5000, '0.0.0.0'); L(15672, 5000, '0.0.0.0'); L(9000, 5000, '0.0.0.0');
L(9229, 6010); L(57006, 6010);

// Kim kime bağlı
C(7000, 3000, 3000); C(7000, 3000, 3000); C(7000, 5173, 3100);
C(3000, 8080, 3200); C(3100, 8080, 3200);
C(3200, 5432, 4000); C(3200, 5432, 4000); C(3200, 6379, 4100); C(3200, 5672, 5000);
C(3300, 5432, 4000); C(3300, 11434, 4300);
C(6010, 9229, 6010);
X(7000, '142.250.187.110', 443); X(7000, '140.82.121.4', 443); X(6000, '13.107.42.18', 443); X(3200, '104.18.39.21', 443);

// Yalnızca örnek veri modunda kullanılan ekler: gerçek taramada bunlar yoklama, docker ps ve kullanıcı etiketlerinden gelir.
const web = (role, title, server, extra = {}) => ({ role, scheme: 'http', status: 200, type: role === 'frontend' ? 'text/html' : 'application/json', server, path: '/', title, docs: '', ...extra });
const box = (name, image, service, containerPort) => ({ name, image, project: 'shop', service, status: 'Up 3 hours', containerPort });
const demo = {
  http: {
    3000: web('frontend', 'Shop · Ana sayfa', 'Next.js'),
    5173: web('frontend', 'Yönetim Paneli', 'Vite'),
    8080: web('backend', '', 'Express', { status: 404, docs: '/api-docs' }),
    8000: web('backend', '', 'uvicorn', { docs: '/docs' }),
    15672: web('frontend', 'RabbitMQ Management', 'Cowboy'),
    9000: web('frontend', 'MinIO Console', 'MinIO')
  },
  labels: {
    3000: { name: 'Mağaza ön yüz', note: '' },
    5173: { name: 'Yönetim paneli', note: '' },
    8080: { name: 'Mağaza API', note: 'canlıya çıkmadan kapat' },
    8000: { name: 'Öneri servisi', note: '' }
  },
  containers: {
    5672: box('shop-rabbitmq-1', 'rabbitmq:3-management', 'rabbitmq', 5672),
    15672: box('shop-rabbitmq-1', 'rabbitmq:3-management', 'rabbitmq', 15672),
    9000: box('shop-minio-1', 'minio/minio:latest', 'minio', 9000)
  },
  changes: [
    { type: 'exposed', port: 8000, proto: 'TCP', app: 'Öneri servisi', exposed: true, ago: 40 },
    { type: 'open', port: 5173, proto: 'TCP', app: 'Yönetim paneli', exposed: false, ago: 310 },
    { type: 'closed', port: 4200, proto: 'TCP', app: 'node.exe', exposed: false, ago: 900 }
  ],
  hosts: [
    { id: 'hdemo000001', name: 'Üretim sunucusu', target: 'deploy@shop-prod', port: null },
    { id: 'hdemo000002', name: 'Test sunucusu', target: 'deploy@shop-staging', port: 2222 }
  ]
};

process.stdout.write(JSON.stringify({
  demo,
  platform: 'win32', isAdmin: false, hostname: 'DEV-PC', osLabel: 'Microsoft Windows 11 Pro',
  scannedAt: 0, localAddrs: ['127.0.0.1', '::1', '0.0.0.0', '::', '192.168.1.24'], excludedRanges: [], processes: procs, sockets
}, null, 1));
