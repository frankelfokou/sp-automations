'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('./_helpers');
const { makeEnv } = require('./lifecycle.test.js');

const settle = async (n = 25) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

const rule = {
  id: 'r_quality01',
  name: 'Quality rule',
  isEnabled: true,
  trigger: { type: 'task.created', params: { scope: 'any' } },
  conditions: { combinator: 'all', items: [] },
  actions: [{ type: 'ui.snack', params: { message: 'Hi', snackType: 'SUCCESS' } }],
  options: { onError: 'continue', maxPerMinute: 20 },
  meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
};

module.exports = async function (t) {
  t.test('ui quality: stylesheet uses host theme tokens and reduced-motion', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'ui', 'ui.css'), 'utf8');
    for (const token of ['--s2', '--radius-sm', '--state-hover', '--transition-duration-s', '--font-size-sm', '--input-border-color-focus']) {
      assert.ok(css.includes(token), 'missing host token ' + token);
    }
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
    assert.ok(css.includes('.spa-skeleton-line'));
    assert.equal(css.includes('system-ui'), false, 'standalone font stack left in CSS');
  });

  t.test('ui quality: skeleton is mounted before host data resolves, then replaced', async () => {
    const e = await makeEnv({ noSettle: true });
    try {
      const before = H.findAll(e.root, (n) => (n.className || '').includes('spa-skeleton'));
      assert.ok(before.length >= 1, 'skeleton shown during load');
      await settle();
      assert.equal(H.findAll(e.root, (n) => (n.className || '').includes('spa-skeleton')).length, 0);
      assert.ok(e.text().includes('No automations yet'));
    } finally {
      await e.destroy();
    }
  });

  t.test('ui quality: nav icons are CSS-only, button text unchanged', async () => {
    const e = await makeEnv();
    try {
      const btn = H.findButton(e.root, 'New automation');
      assert.ok(btn, 'New automation button');
      assert.equal((btn._text || '').trim(), 'New automation');
      assert.ok((btn.className || '').includes('spa-icon-new'));
      const nav = H.findAll(e.root, (n) => n.tagName === 'BUTTON' && (n.className || '').includes('spa-nav-link'));
      assert.equal(nav.length, 4);
      assert.deepEqual(nav.map((b) => (b._text || '').trim()), ['Automations', 'Templates', 'History', 'Diagnostics']);
    } finally {
      await e.destroy();
    }
  });

  t.test('ui quality: toggle is optimistic and does not re-render the list', async () => {
    const e = await makeEnv({ synced: { rules: JSON.stringify({ schemaVersion: 2, rules: [rule] }) } });
    try {
      const list = H.findAll(e.root, (n) => n.id === 'spa-home-list')[0];
      const card = H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-card'))[0];
      const input = H.findAll(e.root, (n) => n.tagName === 'INPUT' && (n.getAttribute('aria-label') || '').startsWith('Toggle automation'))[0];
      assert.ok(list && card && input);
      H.toggle(input, false);
      await settle();
      assert.ok((card.className || '').includes('is-paused'));
      assert.equal(JSON.parse(e.api.synced.rules).rules[0].isEnabled, false);
      assert.equal(H.findAll(e.root, (n) => n.id === 'spa-home-list')[0], list, 'same DOM node — no full re-render');
    } finally {
      await e.destroy();
    }
  });
};
