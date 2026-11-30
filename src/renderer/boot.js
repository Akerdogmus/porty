'use strict';

(async function boot() {
  // Kabuk olayları
  $('#btn-settings').addEventListener('click', () => App.settingsDialog());
  $('#btn-machine').addEventListener('click', () => App.hostsDialog());
  $('#side').addEventListener('click', (e) => {
  });
  window.addEventListener('hashchange', () => App.route());
  window.Assistant.init();

  window.porty.onScan((model) => App.setModel(model));
  App.route();

  try {
    App.reservations = await window.porty.getReservations();
    const state = await window.porty.getState();
    if (state) App.setModel(state);
  } catch (e) {
    window.__errors.push(String(e));
    App.toast('Başlatılamadı: ' + e.message, true);
  }
})();
