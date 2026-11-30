'use strict';
// Taramalar arası fark: yeni açılan, kapanan ve ağa açık hale gelen portlar.

const MAX_EVENTS = 60;

const nameOf = (r) => (r.label && r.label.name) || r.app;

/** Satırların karşılaştırma için özetini çıkarır. */
function snapshot(rows) {
  const m = new Map();
  for (const r of rows) m.set(r.id, { port: r.port, proto: r.proto, app: nameOf(r), exposed: !!r.exposed, group: r.group });
  return m;
}

/**
 * @param {Map|null} prev  önceki taramanın özeti (ilk taramada null: olay üretilmez)
 * @returns {{type:'open'|'closed'|'exposed', port:number, proto:string, app:string, exposed:boolean, group:string, at:number}[]}
 */
function diff(prev, rows, at = Date.now()) {
  if (!prev) return [];
  const out = [];
  const now = snapshot(rows);
  for (const [id, r] of now) {
    const old = prev.get(id);
    if (!old) out.push({ type: 'open', ...r, at });
    else if (!old.exposed && r.exposed) out.push({ type: 'exposed', ...r, at });
  }
  for (const [id, r] of prev) if (!now.has(id)) out.push({ type: 'closed', ...r, at });
  return out;
}

/** Hangi olaylar bildirim olarak gösterilecek? mode: 'off' | 'exposed' | 'all' */
function notable(events, mode) {
  if (mode === 'off') return [];
  return events.filter((e) => {
    if (e.type === 'closed') return false;
    if (e.type === 'exposed') return true;
    if (mode === 'all') return true;
    return e.exposed; // 'exposed' kipinde: yalnızca ağa açık olarak açılan yeni portlar
  });
}

function describe(e) {
  const what = `:${e.port} (${e.app})`;
  if (e.type === 'closed') return `${what} kapandı`;
  if (e.type === 'exposed') return `${what} ağa açık hale geldi`;
  return e.exposed ? `${what} açıldı ve ağa açık` : `${what} açıldı`;
}

/** Bildirim başlığı ve gövdesi (çok olay varsa tek özet). */
function summarize(events) {
  if (!events.length) return null;
  if (events.length === 1) return { title: 'Porty', body: describe(events[0]) };
  const head = events.slice(0, 3).map(describe).join('\n');
  return { title: `Porty · ${events.length} port değişikliği`, body: events.length > 3 ? `${head}\n+${events.length - 3} değişiklik daha` : head };
}

function push(feed, events) {
  return events.concat(feed).slice(0, MAX_EVENTS);
}

module.exports = { snapshot, diff, notable, describe, summarize, push, MAX_EVENTS };
