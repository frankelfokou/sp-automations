'use strict';

const assert = require('node:assert/strict');
const { loadUi } = require('../harness');
const H = require('./_helpers');
const { makeEnv } = require('./lifecycle.test.js');

const settle = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

module.exports = async function (t) {
  t.test('nav regression: router never reads or writes window.location across all routes', async () => {
    const e = await makeEnv({ throwingLocation: true });
    try {
      assert.throws(() => e.dom.window.location.hash, /forbidden/);
      assert.equal(e.router.current().name, 'home');
      const routes = [
        ['#/templates', 'templates'],
        ['#/history', 'history'],
        ['#/diagnostics', 'diagnostics'],
        ['#/builder/new', 'builder'],
        ['#/builder/r_missing01', 'builder'],
        ['#/builder/new?template=tag-lavoro-folder', 'builder'],
        ['#/home', 'home'],
      ];
      for (const [hash, expected] of routes) {
        await e.nav(hash);
        assert.equal(e.router.current().name, expected, hash + ' → ' + e.router.current().name);
        assert.ok(e.text().length > 0, 'view rendered for ' + hash);
      }
      assert.throws(() => { e.dom.window.location.hash = '#/x'; }, /forbidden/);
    } finally {
      await e.destroy();
    }
  });

  t.test('nav regression: no fragment-href anchor in any view; nav entries are buttons', async () => {
    const e = await makeEnv();
    try {
      const labels = Object.keys(e.UI.strings.nav)
        .filter((k) => k !== 'builder')
        .map((k) => e.UI.strings.nav[k]);
      assert.deepEqual(labels, ['Automations', 'Templates', 'History', 'Diagnostics']);
      for (const hash of ['#/home', '#/templates', '#/history', '#/diagnostics', '#/builder/new']) {
        await e.nav(hash);
        const anchors = H.findAll(e.root, (n) => n.tagName === 'A');
        assert.equal(anchors.length, 0, 'anchors found on ' + hash);
        const navButtons = H.findAll(e.root, (n) => n.tagName === 'BUTTON' && (n.className || '').includes('spa-nav-link'));
        assert.equal(navButtons.length, 4, 'nav button count on ' + hash);
        assert.deepEqual(navButtons.map((b) => (b._text || '').trim()), labels);
      }
    } finally {
      await e.destroy();
    }
  });

  t.test('nav regression: nav buttons navigate and mark the active route', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/templates');
      H.click(H.findButton(e.root, 'History'));
      await settle();
      assert.equal(e.router.current().name, 'history');
      const navButtons = H.findAll(e.root, (n) => n.tagName === 'BUTTON' && (n.className || '').includes('spa-nav-link'));
      const historyBtn = navButtons.find((b) => (b._text || '').trim() === 'History');
      assert.ok(historyBtn, 'History nav button');
      assert.ok((historyBtn.className || '').includes('is-active'));
      assert.equal(historyBtn.getAttribute('aria-current'), 'page');
      const automationsBtn = navButtons.find((b) => (b._text || '').trim() === 'Automations');
      assert.equal((automationsBtn.className || '').includes('is-active'), false);
      assert.equal(automationsBtn.getAttribute('aria-current'), null);
    } finally {
      await e.destroy();
    }
  });

  t.test('nav regression: navigate to the current target is a no-op (hash-setter parity)', async () => {
    const { UI } = loadUi();
    const dom = H.makeFakeDom();
    const root = dom.doc.createElement('div');
    root.id = 'app';
    dom.doc.body.appendChild(root);
    let homeEnters = 0;
    let templateEnters = 0;
    const views = {
      home: { enter() { homeEnters += 1; } },
      templates: { enter() { templateEnters += 1; } },
      history: { enter() {} },
      diagnostics: { enter() {} },
      builder: { enter() {} },
    };
    const router = UI.router.create({ win: dom.window, doc: dom.doc, client: null, root, views });
    router.start();
    await settle(2);
    assert.equal(homeEnters, 1);
    router.navigate('home');
    router.navigate('#/home');
    await settle(2);
    assert.equal(homeEnters, 1, 'same target must not re-enter the view');
    router.navigate('#/templates');
    await settle(2);
    assert.equal(templateEnters, 1);
    router.navigate('templates');
    await settle(2);
    assert.equal(templateEnters, 1, 'normalized same target is a no-op');
    router.navigate('#/home');
    await settle(2);
    assert.equal(homeEnters, 2);
    router.stop();
  });
};
