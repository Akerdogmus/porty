'use strict';
// Port listesini CSV ya da Markdown olarak dışa aktarır.

const COLS = [
  ['Port', (r) => r.port],
  ['Protokol', (r) => r.proto],
  ['Etiket', (r) => (r.label && r.label.name) || ''],
  ['Uygulama', (r) => r.app],
  ['Tür', (r) => r.kind],
  ['Rol', (r) => (r.http && r.http.role === 'frontend' ? 'Ön yüz' : r.http && r.http.role === 'backend' ? 'API' : '')],
  ['Grup', (r) => r.groupLabel || ''],
  ['Durum', (r) => (r.conns > 0 ? `Bağlı (${r.conns})` : r.idle ? 'Boşta' : 'Dinliyor')],
  ['Adres', (r) => (r.binds || []).join(' ')],
  ['Erişim', (r) => ({ all: 'Tüm ağa açık', lan: 'Yerel ağa açık', local: 'Yalnızca yerel' }[r.exposure] || '')],
  ['PID', (r) => r.pid],
  ['Not', (r) => (r.label && r.label.note) || '']
];

/** Hücreyi CSV için kaçışlar; =, +, -, @ ile başlayan değerler elektronik tabloda formül sayılmasın diye ' ile başlatılır. */
function csvCell(v) {
  let s = String(v == null ? '' : v).replace(/\r?\n/g, ' ');
  if (typeof v !== 'number' && /^[=+\-@\t]/.test(s)) s = "'" + s;
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows) {
  const lines = [COLS.map((c) => csvCell(c[0])).join(',')];
  for (const r of rows) lines.push(COLS.map((c) => csvCell(c[1](r))).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n'; // BOM: Excel Türkçe karakterleri doğru açsın
}

const mdCell = (v) => String(v == null ? '' : v).replace(/\r?\n/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/([`*_<>[\]])/g, '\\$1');

function toMarkdown(rows, meta = {}) {
  const when = new Date(meta.scannedAt || Date.now()).toISOString().replace('T', ' ').slice(0, 16);
  const head = `# Port listesi: ${mdCell(meta.hostname || '')}\n\n${rows.length} port · ${mdCell(meta.osLabel || '')} · ${when} UTC\n\n`;
  const cols = COLS.filter((c) => c[0] !== 'PID' && c[0] !== 'Grup');
  const table = [
    `| ${cols.map((c) => c[0]).join(' | ')} |`,
    `| ${cols.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${cols.map((c) => mdCell(c[1](r))).join(' | ')} |`)
  ];
  return head + table.join('\n') + '\n';
}

module.exports = { toCsv, toMarkdown, csvCell, mdCell };
