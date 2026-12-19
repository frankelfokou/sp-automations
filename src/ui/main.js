(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});
  if (typeof document === 'undefined') return;

  function boot() {
    var rootEl = document.getElementById('app');
    if (!rootEl) return;
    var client = UI.createClient({ win: root, api: root.PluginAPI });
    var router = UI.router.create({
      win: root,
      doc: document,
      client: client,
      root: rootEl,
      views: UI.views,
    });
    UI.routerInstance = router;
    router.start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
