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

  t.test('ui quality: tag options use the tag color and Material icon', async () => {
    const e = await makeEnv({
      tags: [
        { id: 't_alpha', title: 'Alpha', color: '#ab47bc', icon: 'work' },
        { id: 't_beta', title: 'Beta', color: null, icon: 'label' },
      ],
    });
    try {
      await e.nav('#/builder/new');
      const addSelect = H.findAll(e.root, (n) => n.tagName === 'SELECT' && Array.from(n.options || []).some((o) => o.value === 'task.addTags'))[0];
      H.change(addSelect, 'task.addTags');
      await settle(2);
      H.click(H.findButton(e.root, 'Add action'));
      await settle(2);
      const options = H.findAll(e.root, (n) => (n.className || '').includes('spa-tag-option'));
      assert.equal(options.length, 2);
      const alpha = options.find((o) => H.textOf(o).includes('Alpha'));
      assert.ok(alpha, 'Alpha tag option');
      assert.ok((alpha.getAttribute('style') || '').includes('#ab47bc'));
      assert.equal(H.textOf(alpha).includes('work'), true, 'Material icon ligature');
      assert.equal(H.findAll(alpha, (n) => (n.className || '').includes('spa-tag-icon')).length, 1);
      assert.equal(H.findAll(alpha, (n) => (n.className || '').includes('spa-tag-dot')).length, 0);
      const beta = options.find((o) => H.textOf(o).includes('Beta'));
      assert.ok((beta.getAttribute('style') || '').includes('var(--text-color-muted)'));
      const box = H.findAll(alpha, (n) => n.tagName === 'INPUT' && n.getAttribute('type') === 'checkbox')[0];
      assert.ok(box, 'checkbox still present');
      H.toggle(box, true);
      await settle(2);
      assert.ok(e.text().includes('add tags: Alpha'));
    } finally {
      await e.destroy();
    }
  });

  t.test('ui quality: unsafe tag colors are replaced by the theme token', async () => {
    const e = await makeEnv({ tags: [{ id: 't_x', title: 'Unsafe', color: 'url(javascript:alert(1))', icon: 'warning' }] });
    try {
      await e.nav('#/builder/new');
      const addSelect = H.findAll(e.root, (n) => n.tagName === 'SELECT' && Array.from(n.options || []).some((o) => o.value === 'task.addTags'))[0];
      H.change(addSelect, 'task.addTags');
      await settle(2);
      H.click(H.findButton(e.root, 'Add action'));
      await settle(2);
      const option = H.findAll(e.root, (n) => (n.className || '').includes('spa-tag-option'))[0];
      assert.ok(option);
      assert.ok((option.getAttribute('style') || '').includes('var(--text-color-muted)'));
      assert.equal((option.getAttribute('style') || '').includes('javascript'), false);
    } finally {
      await e.destroy();
    }
  });

  t.test('ui quality: native selects get rounded native styling and calm popups', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'ui', 'ui.css'), 'utf8');
    assert.ok(css.includes('.spa-input:is(select)'));
    assert.ok(css.includes('optgroup'));
    assert.ok(css.includes('--radius-lg'));
    assert.ok(css.includes('--whiteframe-shadow-1dp'));
  });

  t.test('ui quality: a tag referenced by title resolves to its colored entry once', async () => {
    const refRule = {
      id: 'r_ref00001', name: 'Ref rule', isEnabled: true,
      trigger: { type: 'task.created', params: { scope: 'any' } },
      conditions: { combinator: 'all', items: [] },
      actions: [{ type: 'task.addTags', params: { tagIds: ['Alpha'], createIfMissing: true } }],
      options: { onError: 'continue', maxPerMinute: 20 },
      meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
    };
    const e = await makeEnv({
      synced: { rules: JSON.stringify({ schemaVersion: 2, rules: [refRule] }) },
      tags: [{ id: 't_alpha', title: 'Alpha', color: '#ab47bc', icon: 'work' }],
    });
    try {
      await e.nav('#/builder/r_ref00001');
      const options = H.findAll(e.root, (n) => (n.className || '').includes('spa-tag-option'));
      assert.equal(options.length, 1, 'no duplicate tag row');
      const option = options[0];
      assert.ok((option.getAttribute('style') || '').includes('#ab47bc'));
      assert.equal(H.textOf(option).includes('work'), true);
      const box = H.findAll(option, (n) => n.tagName === 'INPUT' && n.getAttribute('type') === 'checkbox')[0];
      assert.equal(box.checked, true, 'title reference marks the tag selected');
      H.toggle(box, false);
      await settle(2);
      assert.ok(e.text().includes('set tags to: (none)') || e.text().includes('add tags: '));
    } finally {
      await e.destroy();
    }
  });
};
