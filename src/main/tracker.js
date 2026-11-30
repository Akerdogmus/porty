'use strict';
// Zaman içinde izleme: boşta kalma (bağlantı almama süresi) ve bağlantı geçmişi.
// Not: Windows/Linux'ta port başına bayt sayacı yok; "boşta" = Porty'nin gözlediği süre boyunca
// hiç bağlantı görülmemesi demektir.

const HISTORY = 60;

function humanize(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'az önce';
  if (m < 60) return `${m} dakikadır`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} saattir`;
  return `${Math.floor(h / 24)} gündür`;
}

class Tracker {
  constructor(persisted) {
    this.seen = (persisted && persisted.seen) || {};
    this.history = new Map();
  }

  apply(ports, now, idleMs) {
    const alive = new Set();
    for (const row of ports) {
      alive.add(row.id);
      const started = row.process.started || null;
      let s = this.seen[row.id];
      if (!s || s.started !== started) {
        s = this.seen[row.id] = { firstSeen: now, lastActive: now, started };
      }
      if (row.conns > 0) s.lastActive = now;
      row.firstSeen = s.firstSeen;
      row.idleMs = now - s.lastActive;
      row.idle = row.proto === 'TCP' && row.conns === 0 && !row.protected && row.idleMs >= idleMs;
      row.idleText = row.idle ? `${humanize(row.idleMs)} bağlantı almadı` : '';
      row.observedMs = now - s.firstSeen;

      let h = this.history.get(row.id);
      if (!h) { h = []; this.history.set(row.id, h); }
      h.push([row.incoming.length, row.outgoing.length]);
      if (h.length > HISTORY) h.shift();
      row.history = h.slice();
    }
    for (const k of Object.keys(this.seen)) if (!alive.has(k)) delete this.seen[k];
    for (const k of [...this.history.keys()]) if (!alive.has(k)) this.history.delete(k);
  }

  snapshot() {
    return { seen: this.seen };
  }
}

module.exports = { Tracker, humanize };
