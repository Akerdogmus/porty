'use strict';
// Asistan paneli: port ve ağ komutları konusunda sohbet. Yanıtlar ana süreçte üretilir; burada yalnızca gösterilir.

window.Assistant = (function () {
  const history = []; // {role, content} — yalnızca bu oturumda, diske yazılmaz
  const shown = []; // ekranda görünenler: {role:'user'|'bot'|'err', content}
  let cfg = null;
  let busy = false;
  let focusId = '';
  let drawer, fab;
  let pull = null; // {model, pct, status} indirme sürerken
  let pullErr = '';
  let streamSeq = 0;
  let streamId = 0;

  const SUGGEST = [
    'Bu makinede ağa açık hangi portlar riskli olabilir?',
    '3000 portunu hangi süreç kullanıyor, nasıl kapatırım?',
    'Windows’ta bir portu kullanan süreci nasıl bulurum?',
    'Boşta duran hangi servisleri kapatabilirim?'
  ];

  // Güvenli, minimal markdown: önce her şeyi kaçışla, sonra yalnızca kod/kalın/liste biçimlendir.
  function inline(s) {
    return esc(s).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  }
  function textBlock(t) {
    const out = [];
    let list = [];
    const flush = () => { if (list.length) { out.push('<ul>' + list.map((x) => `<li>${inline(x)}</li>`).join('') + '</ul>'); list = []; } };
    for (const line of t.split('\n')) {
      const m = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(line);
      if (m) { list.push(m[1]); continue; }
      flush();
      if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    flush();
    return out.join('');
  }
  function md(text) {
    const parts = String(text).split(/```[\w-]*\n?([\s\S]*?)```/);
    return parts
      .map((p, i) => {
        if (i % 2) {
          const code = p.replace(/\n+$/, '');
          return `<div class="codeblk"><pre>${esc(code)}</pre><button class="btn sm" data-ai="copy" data-code="${esc(code)}">Kopyala</button></div>`;
        }
        return textBlock(p);
      })
      .join('');
  }

  function configured() {
    if (!cfg) return false;
    if (cfg.provider === 'anthropic') return cfg.hasKey;
    return !!(cfg.local && cfg.local.ollamaFound && cfg.local.modelReady && !cfg.local.blocked);
  }

  const fmtPct = (p) => (p && p.pct != null ? ` %${p.pct}` : '');

  // Henüz hazır değilse ne yapılacağını gösteren kart
  function setupCard() {
    if (!cfg) return '';
    if (cfg.provider === 'anthropic') {
      return `<div class="ai-cfg"><span>${ic('warn', 14)} Anthropic için API anahtarı gerekli.</span><button class="btn sm" data-ai="settings">${ic('gear', 13)} Asistan ayarlarını aç</button></div>`;
    }
    const l = cfg.local || {};
    if (l.blocked) {
      return `<div class="ai-cfg"><span>${ic('warn', 14)} Yönetici modunda yerel asistan kapalıdır (güvenlik için model yükseltilmiş yetkiyle çalıştırılmaz). Asistanı kullanmak için Porty'yi normal modda başlat.</span></div>`;
    }
    if (!l.ollamaFound) {
      return `<div class="ai-cfg"><span>${ic('warn', 14)} Yerel model için bu bilgisayarda Ollama kurulu olmalı. Kurulumdan sonra model tek tıkla indirilir.</span><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-ai="site">${ic('ext', 13)} Ollama'yı indir</button><button class="btn sm" data-ai="recheck">${ic('refresh', 13)} Yeniden kontrol et</button></div></div>`;
    }
    if (pull) {
      return `<div class="ai-cfg"><span>${ic('clock', 14)} ${esc(pull.model)} indiriliyor${fmtPct(pull)}. Bu bir kez yapılır.</span><div class="bar"><i style="width:${pull.pct || 0}%"></i></div><span class="sub">${esc(pull.status || '')}</span></div>`;
    }
    const err = pullErr ? `<span style="color:var(--red-t)">${esc(pullErr)}</span>` : '';
    return `<div class="ai-cfg"><span>${ic('info', 14)} Yerel model henüz indirilmemiş: <b>${esc(cfg.localModel || l.recommended)}</b>${cfg.localModel === l.recommended ? ' (yaklaşık 5,6 GB)' : ''}. İnternet yalnızca indirme için gerekir; sonra çevrimdışı çalışır.</span>${err}<button class="btn sm primary" data-ai="pull">Modeli indir</button></div>`;
  }

  function focusLabel() {
    if (!focusId || !App.model) return '';
    const r = App.model.ports.find((p) => p.id === focusId);
    return r ? `:${r.port} · ${r.app}` : '';
  }

  function render() {
    if (!drawer) return;
    const msgsEl = $('#ai-msgs', drawer);
    let html = '';
    if (!shown.length) {
      html += `<div class="ai-intro"><h3>Port ve ağ asistanı</h3><span>Portlar, süreçler ve ağ komutları hakkında soru sorabilirsin. Başka konulara cevap vermem. Komutları ben çalıştırmam, yalnızca önerim.</span></div>`;
      if (!configured()) html += setupCard();
    }
    for (const m of shown) {
      if (m.role === 'bot' && m.streaming && !m.content) continue; // ilk parça gelene kadar yazıyor göstergesi
      html += m.role === 'user' ? `<div class="msg user">${esc(m.content).replace(/\n/g, '<br>')}</div>` : m.role === 'err' ? `<div class="msg err">${esc(m.content)}</div>` : `<div class="msg bot">${md(m.content)}</div>`;
    }
    const streaming = shown.length && shown[shown.length - 1].streaming && shown[shown.length - 1].content;
    if (busy && !streaming) html += `<div class="msg bot"><span class="typing"><i></i><i></i><i></i></span></div>`;
    msgsEl.innerHTML = html;
    msgsEl.scrollTop = msgsEl.scrollHeight;

    $('#ai-sugg', drawer).innerHTML = shown.length ? '' : SUGGEST.map((s) => `<button class="chip" data-ai="sugg" data-q="${esc(s)}">${esc(s)}</button>`).join('');
    const fl = focusLabel();
    $('#ai-focus', drawer).innerHTML = fl ? `<div class="ai-focus">${ic('graph', 13)}<span class="ell">Odak: ${esc(fl)}</span><button data-ai="unfocus" aria-label="Odağı kaldır">${ic('x', 12)}</button></div>` : '';
    $('#ai-send', drawer).disabled = busy;
  }

  async function startPull() {
    if (pull) return;
    pullErr = '';
    pull = { model: (cfg && cfg.localModel) || (cfg && cfg.local && cfg.local.recommended) || 'gemma3n:e2b', pct: 0, status: 'Başlıyor…' };
    render();
    const r = await window.porty.assistantPull(pull.model);
    pull = null;
    if (!r.ok) pullErr = r.error || 'İndirilemedi.';
    await refreshConfig();
    if (r.ok) App.toast('Yerel model hazır. Soru sorabilirsin.');
  }

  async function send(text) {
    text = String(text || '').trim();
    if (!text || busy) return;
    if (!configured()) { render(); App.toast('Asistan henüz hazır değil; panelde ne yapılacağı yazıyor.', true); return; }
    shown.push({ role: 'user', content: text });
    history.push({ role: 'user', content: text });
    const bot = { role: 'bot', content: '', streaming: true };
    shown.push(bot);
    streamId = ++streamSeq;
    const mine = streamId;
    busy = true;
    render();
    let res;
    try { res = await window.porty.assistantChat({ messages: history, focusId, streamId: mine }); } catch (e) { res = { ok: false, error: e.message }; }
    busy = false;
    bot.streaming = false;
    if (res.ok) {
      bot.content = res.text;
      history.push({ role: 'assistant', content: res.text });
    } else {
      shown.splice(shown.indexOf(bot), 1);
      shown.push({ role: 'err', content: res.error || 'Yanıt alınamadı.' });
      history.pop(); // başarısız kullanıcı mesajı geçmişte kalmasın, tekrar denenebilsin
    }
    render();
  }

  function onDelta(d) {
    if (!d || d.streamId !== streamId || !busy) return;
    const bot = shown[shown.length - 1];
    if (!bot || !bot.streaming) return;
    bot.content += d.text;
    render();
  }

  async function refreshConfig() {
    try { cfg = await window.porty.assistantGet(); } catch { cfg = null; }
    render();
  }

  function show(on) {
    drawer.hidden = !on;
    fab.hidden = on;
    if (on) {
      // Panel açılınca yerel modeli arka planda belleğe al; ilk soru hızlı gelsin
      refreshConfig().then(() => { if (configured() && cfg.provider === 'local') window.porty.assistantWarm(); });
      setTimeout(() => $('#ai-in', drawer).focus(), 0);
    }
  }

  function open(opts = {}) {
    if (opts.focusId !== undefined) focusId = opts.focusId || '';
    show(true);
    if (opts.ask) {
      refreshConfig().then(() => {
        if (configured()) send(opts.ask);
        else { $('#ai-in', drawer).value = opts.ask; }
      });
    }
  }

  function init() {
    fab = document.createElement('button');
    fab.className = 'fab';
    fab.id = 'ai-fab';
    fab.innerHTML = `${ic('spark', 16)} Asistan`;
    fab.setAttribute('aria-label', 'Port asistanını aç');
    drawer = document.createElement('aside');
    drawer.id = 'assistant';
    drawer.hidden = true;
    drawer.setAttribute('aria-label', 'Port asistanı');
    drawer.innerHTML = `
      <div class="ai-head"><div><b>Asistan</b><span class="sub">Portlar ve ağ komutları</span></div>
        <div class="acts"><button class="dlg-x" data-ai="reset" title="Yeni sohbet" aria-label="Yeni sohbet">${ic('trash', 15)}</button><button class="dlg-x" data-ai="settings" title="Asistan ayarları" aria-label="Asistan ayarları">${ic('gear', 15)}</button><button class="dlg-x" data-ai="close" aria-label="Asistanı kapat">${ic('x', 15)}</button></div></div>
      <div class="ai-msgs" id="ai-msgs" aria-live="polite"></div>
      <div class="ai-sugg" id="ai-sugg"></div>
      <div id="ai-focus"></div>
      <form class="ai-form" id="ai-form"><textarea id="ai-in" rows="2" placeholder="Port ya da komut sor…" aria-label="Mesajın"></textarea><button class="btn primary" id="ai-send" type="submit">${ic('send', 14)} Gönder</button></form>`;
    document.body.append(fab, drawer);

    fab.addEventListener('click', () => show(true));
    $('#ai-form', drawer).addEventListener('submit', (e) => {
      e.preventDefault();
      const ta = $('#ai-in', drawer);
      const t = ta.value;
      ta.value = '';
      send(t);
    });
    $('#ai-in', drawer).addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#ai-form', drawer).requestSubmit(); }
      if (e.key === 'Escape') show(false);
    });
    drawer.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ai]');
      if (!b) return;
      switch (b.dataset.ai) {
        case 'close': show(false); break;
        case 'settings': App.settingsDialog(); break;
        case 'sugg': send(b.dataset.q); break;
        case 'pull': startPull(); break;
        case 'site': window.porty.openOllamaSite(); break;
        case 'recheck': refreshConfig(); break;
        case 'copy': copyText(b.dataset.code); break;
        case 'unfocus': focusId = ''; render(); break;
        case 'reset': history.length = 0; shown.length = 0; busy = false; render(); break;
      }
    });
    window.porty.onAssistantDelta(onDelta);
    window.porty.onAssistantPull((p) => { if (pull) { pull = { ...pull, pct: p.pct == null ? pull.pct : p.pct, status: p.status || pull.status }; render(); } });
    refreshConfig();
  }

  return { init, open, refreshConfig, md, send, startPull };
})();
