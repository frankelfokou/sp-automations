(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});

  var ROUTES = ['home', 'builder', 'templates', 'history', 'diagnostics'];

  function parseHash(hash) {
    var raw = String(hash || '').replace(/^#\/?/, '');
    var qi = raw.indexOf('?');
    var query = {};
    if (qi !== -1) {
      raw.slice(qi + 1).split('&').forEach(function (pair) {
        if (!pair) return;
        var kv = pair.split('=');
        query[decodeURIComponent(kv[0])] = decodeURIComponent(kv.slice(1).join('=') || '');
      });
      raw = raw.slice(0, qi);
    }
    var parts = raw.split('/').filter(Boolean);
    var name = parts[0] || 'home';
    if (ROUTES.indexOf(name) === -1) name = 'home';
    var params = { id: parts[1] || null, query: query };
    return { name: name, params: params };
  }

  function createRouter(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var doc = opts.doc || (win && win.document);
    var client = opts.client;
    var rootEl = opts.root;
    var views = opts.views || (UI.views || {});
    var current = null;
    var cleanups = [];
    var globalCleanups = [];
    var running = false;
    var hookBound = false;
    var refreshTimer = null;

    var ctx = {
      doc: doc,
      client: client,
      navigate: function (hash) {
        var target = hash.charAt(0) === '#' ? hash : '#/' + hash.replace(/^\//, '');
        if (win && win.location) win.location.hash = target;
        else render();
      },
      addCleanup: function (fn) {
        if (typeof fn === 'function') cleanups.push(fn);
      },
      refresh: function () {
        if (current && current.view && typeof current.view.refresh === 'function') {
          try {
            current.view.refresh();
          } catch (e) {
            if (root.console && root.console.error) root.console.error('[sp-automations] refresh failed', e);
          }
        }
      },
      showError: function (message) {
        if (!rootEl || !doc) return;
        var existing = doc.getElementById ? doc.getElementById('app-banner') : null;
        if (!existing) {
          existing = UI.dom.el(doc, 'div', { id: 'app-banner', className: 'spa-banner', role: 'alert' });
          if (rootEl.parentNode) rootEl.parentNode.insertBefore(existing, rootEl);
          else rootEl.appendChild(existing);
        }
        UI.dom.clear(existing);
        existing.appendChild(UI.dom.el(doc, 'span', { text: UI.t('errors.bannerTitle') + ': ' + message }));
        if (views.diagnostics) {
          existing.appendChild(
            UI.dom.el(doc, 'button', {
              className: 'spa-link',
              text: UI.t('errors.openDiagnostics'),
              onClick: function () { ctx.navigate('diagnostics'); },
            }),
          );
        }
      },
      confirmLeave: function (message) {
        if (win && typeof win.confirm === 'function') return !!win.confirm(message);
        return true;
      },
      clearError: function () {
        if (!doc || !doc.getElementById) return;
        var existing = doc.getElementById('app-banner');
        if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
      },
    };

    function runCleanups(list) {
      while (list.length) {
        var fn = list.pop();
        try {
          fn();
        } catch (e) {
          if (root.console && root.console.error) root.console.error('[sp-automations] cleanup failed', e);
        }
      }
    }

    function renderNav() {
      var nav = UI.dom.el(doc, 'nav', { className: 'spa-nav', 'aria-label': 'Sections' });
      var labels = UI.strings.nav;
      ROUTES.forEach(function (name) {
        if (name === 'builder') return;
        var label = labels[name] || name;
        nav.appendChild(
          UI.dom.el(doc, 'a', {
            href: '#/' + name,
            className: 'spa-nav-link' + (current && current.name === name ? ' is-active' : ''),
            text: label,
            'data-route': name,
          }),
        );
      });
      return nav;
    }

    function ensureHook() {
      if (hookBound || !client) return;
      hookBound = true;
      client.onHook('dataChanged', function () {
        if (refreshTimer !== null) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(function () {
          refreshTimer = null;
          ctx.refresh();
        }, 500);
      });
      globalCleanups.push(function () {
        if (refreshTimer !== null) clearTimeout(refreshTimer);
        refreshTimer = null;
      });
    }

    function render() {
      if (!running || !rootEl || !doc) return;
      var hash = win && win.location ? win.location.hash : '';
      var route = parseHash(hash || '#/home');
      if (current && current.view && typeof current.view.leave === 'function') {
        try {
          current.view.leave();
        } catch (e) {
          if (root.console && root.console.error) root.console.error('[sp-automations] leave failed', e);
        }
      }
      runCleanups(cleanups);
      var view = views[route.name] || views.home;
      current = { name: route.name, params: route.params, view: view };
      UI.dom.clear(rootEl);
      var shell = UI.dom.el(doc, 'div', { className: 'spa-shell' });
      shell.appendChild(
        UI.dom.el(doc, 'header', { className: 'spa-header' }, [
          UI.dom.el(doc, 'h1', { text: UI.t('appTitle') }),
          renderNav(),
        ]),
      );
      var body = UI.dom.el(doc, 'main', { className: 'spa-main' });
      shell.appendChild(body);
      rootEl.appendChild(shell);
      if (view && typeof view.enter === 'function') {
        try {
          Promise.resolve(view.enter(body, ctx, route.params)).catch(function (e) {
            ctx.showError(e && e.message ? e.message : String(e));
          });
        } catch (e) {
          ctx.showError(e && e.message ? e.message : String(e));
        }
      }
    }

    function onHashChange() {
      render();
    }

    return {
      start: function () {
        if (running) return;
        running = true;
        ensureHook();
        if (win && win.addEventListener) win.addEventListener('hashchange', onHashChange);
        globalCleanups.push(function () {
          if (win && win.removeEventListener) win.removeEventListener('hashchange', onHashChange);
        });
        render();
      },
      stop: function () {
        running = false;
        if (current && current.view && typeof current.view.leave === 'function') {
          try {
            current.view.leave();
          } catch (e) {
            if (root.console && root.console.error) root.console.error('[sp-automations] leave failed', e);
          }
        }
        runCleanups(cleanups);
        runCleanups(globalCleanups);
        current = null;
      },
      navigate: ctx.navigate,
      refresh: ctx.refresh,
      showError: ctx.showError,
      current: function () {
        return current ? { name: current.name, params: current.params } : null;
      },
      parseHash: parseHash,
    };
  }

  UI.router = { create: createRouter, parseHash: parseHash, ROUTES: ROUTES };
})(typeof window !== 'undefined' ? window : globalThis);
