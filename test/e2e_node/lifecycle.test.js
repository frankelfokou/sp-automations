'use strict';

const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadHost, loadUi, FakePluginAPI, createFakeIdb, makeMemoryStorage, plain, ROOT } = require('../harness');
const H = require('./_helpers');

const settle = async (n = 25) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

const makeRule = (over = {}) => ({
  id: 'r_e2e00001',
  name: 'Rule',
  isEnabled: true,
  trigger: { type: 'task.created', params: { scope: 'any' } },
  conditions: { combinator: 'all', items: [] },
  actions: [{ type: 'ui.snack', params: { message: 'Hi', snackType: 'SUCCESS' } }],
  options: { onError: 'continue', maxPerMinute: 20 },
  meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
  ...over,
});

async function makeEnv(opts = {}) {
  const SpA = loadHost({ includeApp: true });
  const api = new FakePluginAPI({
    tasks: opts.tasks || [],
    synced: opts.synced || {},
    counters: opts.counters || {},
    projects: opts.projects,
    tags: opts.tags,
  });
  const clock = opts.clock || Date.parse('2026-12-19T12:00:00');
  const app = SpA.app.start(api, {
    indexedDB: opts.indexedDB || createFakeIdb(opts.idb),
    localStorage: makeMemoryStorage(),
    now: () => clock,
    setTimeout,
    clearTimeout,
  });
  await api.runReady();
  const { UI } = loadUi();
  const dom = H.makeFakeDom();
  const root = dom.doc.createElement('div');
  root.id = 'app';
  dom.doc.body.appendChild(root);
  const iframeHooks = {};
  const iframeApi = {
    registerHook(hook, fn) {
      (iframeHooks[hook] = iframeHooks[hook] || []).push(fn);
    },
    formatDate(d) {
      try {
        return new Date(d).toISOString().slice(0, 16).replace('T', ' ');
      } catch (e) {
        return String(d);
      }
    },
    getAllProjects: () => api.getAllProjects(),
    getAllTags: () => api.getAllTags(),
    getTasks: () => api.getTasks(),
    getSelectedTask: () => api.getSelectedTask(),
    getFocusedTask: () => api.getFocusedTask(),
  };
  const client = UI.createClient({ win: dom.window, api: iframeApi });
  dom.window.parent = {
    postMessage(msg) {
      if (!msg || msg.type !== 'PLUGIN_MESSAGE') return;
      api
        .sendMessage(msg.message)
        .then(
          (res) => dom.window.emitMessage({ type: 'PLUGIN_MESSAGE_RESPONSE', messageId: msg.messageId, result: res }),
          (err) => dom.window.emitMessage({ type: 'PLUGIN_MESSAGE_ERROR', messageId: msg.messageId, error: err.message }),
        );
    },
  };
  if (opts.throwingLocation) {
    Object.defineProperty(dom.window, 'location', {
      configurable: true,
      value: {
        get hash() { throw new Error('location.hash read is forbidden in the plugin UI'); },
        set hash(v) { throw new Error('location.hash write is forbidden in the plugin UI'); },
      },
    });
  }
  const router = UI.router.create({ win: dom.window, doc: dom.doc, client, root, views: UI.views });
  router.start();
  await settle();
  return {
    SpA,
    api,
    app,
    UI,
    dom,
    root,
    router,
    iframeHooks,
    client,
    text: () => H.textOf(root),
    async nav(hash) {
      router.navigate(hash);
      await settle();
    },
    async fireHook(hook, payload) {
      await api.emitHook(hook, payload);
      (iframeHooks[hook] || []).forEach((fn) => {
        try {
          fn(payload);
        } catch (e) {
          /* handler error must not leak */
        }
      });
      await settle();
    },
    async destroy() {
      try {
        router.stop();
      } catch (e) {
        /* ignore */
      }
      try {
        await api.runUnload();
      } catch (e) {
        /* ignore */
      }
    },
  };
}

const savedWith = (rules, extra) => ({ ...(extra || {}), rules: JSON.stringify({ schemaVersion: 2, rules }) });

const suite = async function (t) {
  t.test('e2e 1: boot renders home shell and empty state', async () => {
    const e = await makeEnv();
    try {
      assert.match(e.text(), /Sp-Automations/);
      assert.match(e.text(), /No automations yet/);
      assert.ok(H.findButton(e.root, 'New automation'));
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 2: saved automation renders card sentence and status', async () => {
    const e = await makeEnv({ synced: savedWith([makeRule({ meta: { createdAt: 1, updatedAt: 1, runCount: 2, lastRunAt: 123, lastOutcome: 'ok', errorCount: 0 } })]) });
    try {
      assert.ok(e.text().includes('When a task is created · Then show message "Hi"'));
      assert.ok(e.text().includes('ok'));
      const toggle = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') && n.getAttribute('aria-label').startsWith('Toggle automation'))[0];
      assert.ok(toggle && toggle.checked === true);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 3: toggle pauses automation and persists it', async () => {
    const e = await makeEnv({ synced: savedWith([makeRule()]) });
    try {
      const toggle = H.findAll(e.root, (n) => n.tagName === 'INPUT' && (n.getAttribute('aria-label') || '').startsWith('Toggle automation'))[0];
      if (!toggle) throw new Error('DBG toggle missing, text=' + e.text().slice(0, 300));
      H.toggle(toggle, false);
      await settle();
      assert.equal(JSON.parse(e.api.synced.rules).rules[0].isEnabled, false);
      const card = H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-card'))[0];
      assert.ok((card.className || '').includes('is-paused'));
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 4: search filters cards by name', async () => {
    const e = await makeEnv({
      synced: savedWith([
        makeRule({ id: 'r_alpha001', name: 'Alpha rule' }),
        makeRule({ id: 'r_beta0001', name: 'Beta rule', actions: [{ type: 'ui.snack', params: { message: 'B', snackType: 'SUCCESS' } }] }),
      ]),
    });
    try {
      const search = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('type') === 'search' && n.getAttribute('aria-label') === 'Search')[0];
      H.input(search, 'alpha');
      await settle(2);
      const cards = H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-card'));
      assert.equal(cards.length, 1);
      assert.ok(H.textOf(cards[0]).includes('Alpha rule'));
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 5: filter chips Active/Paused/Errors', async () => {
    const e = await makeEnv({
      synced: savedWith([
        makeRule({ id: 'r_active01', name: 'Active one' }),
        makeRule({ id: 'r_paused01', name: 'Paused one', isEnabled: false }),
        makeRule({ id: 'r_err00001', name: 'Error one', meta: { createdAt: 1, updatedAt: 1, runCount: 1, lastRunAt: 5, lastOutcome: 'error', errorCount: 1 } }),
      ]),
    });
    try {
      const chip = (label) => H.findButton(e.root, label);
      H.click(chip('Paused'));
      await settle(2);
      let cards = H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-card'));
      assert.equal(cards.length, 1);
      assert.ok(H.textOf(cards[0]).includes('Paused one'));
      H.click(chip('Errors'));
      await settle(2);
      cards = H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-card'));
      assert.equal(cards.length, 1);
      assert.ok(H.textOf(cards[0]).includes('Error one'));
      H.click(chip('All'));
      await settle(2);
      cards = H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-card'));
      assert.equal(cards.length, 3);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 6: duplicate creates a second automation', async () => {
    const e = await makeEnv({ synced: savedWith([makeRule({ name: 'Original' })]) });
    try {
      H.click(H.findButton(e.root, 'Duplicate'));
      await settle();
      const rules = JSON.parse(e.api.synced.rules).rules;
      assert.equal(rules.length, 2);
      assert.notEqual(rules[0].id, rules[1].id);
      assert.match(rules[1].name, /Original \(copy\)/);
      assert.equal(e.text().split('Original').length >= 3, true);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 7: delete asks for confirmation and removes the automation', async () => {
    const e = await makeEnv({ synced: savedWith([makeRule({ name: 'To delete' })]) });
    try {
      H.click(H.findButton(e.root, 'Delete'));
      await settle(2);
      assert.match(e.text(), /Delete automation "To delete"\? This cannot be undone\./);
      const confirm = H.findButton(e.root, 'Confirm');
      assert.ok(confirm);
      H.click(confirm);
      await settle();
      assert.equal(JSON.parse(e.api.synced.rules).rules.length, 0);
      assert.match(e.text(), /No automations yet/);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 8: export downloads a valid JSON file with the schema version', async () => {
    const e = await makeEnv({ synced: savedWith([makeRule()]) });
    try {
      H.click(H.findButton(e.root, 'Import / Export'));
      await settle(2);
      H.click(H.findButton(e.root, 'Export JSON file'));
      await settle();
      assert.equal(e.api.calls.downloadFile.length, 1);
      const dl = e.api.calls.downloadFile[0];
      assert.match(dl.filename, /^sp-automations-export-\d{4}-\d{2}-\d{2}\.json$/);
      const payload = JSON.parse(dl.data);
      assert.equal(payload.schemaVersion, 2);
      assert.equal(payload.rules.length, 1);
      assert.ok(payload.settings);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 9: paste import imports valid rules and reports skipped ones', async () => {
    const e = await makeEnv();
    try {
      H.click(H.findButton(e.root, 'Import / Export'));
      await settle(2);
      const ta = H.findAll(e.root, (n) => n.tagName === 'TEXTAREA')[0];
      const bad = makeRule({ id: 'r_bad00001', name: 'Bad', actions: [] });
      H.input(ta, JSON.stringify({ schemaVersion: 2, rules: [makeRule({ id: 'r_good0001', name: 'Good' }), bad] }));
      H.click(H.findButton(e.root, 'Import'));
      await settle();
      assert.match(e.text(), /Imported 1 automation\(s\), skipped 1\./);
      assert.match(e.text(), /Bad: /);
      assert.equal(JSON.parse(e.api.synced.rules).rules.length, 1);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 10: home dry run on a non-task automation records dry outcome', async () => {
    const rule = makeRule({
      trigger: { type: 'manual.run', params: {} },
      actions: [{ type: 'ui.snack', params: { message: 'dry', snackType: 'SUCCESS' } }],
    });
    const e = await makeEnv({ synced: savedWith([rule]) });
    try {
      H.click(H.findButton(e.root, 'Dry run'));
      await settle();
      assert.ok(e.text().includes('Run result: dry run'), e.text());
      assert.equal(e.api.calls.showSnack.length, 0);
      const hist = await e.api.sendMessage({ type: 'history:get', payload: {} });
      assert.equal(hist.entries[0].mode, 'dry');
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 11: home run with target picker requires a task and runs with focused task', async () => {
    const e = await makeEnv({ synced: savedWith([makeRule({ actions: [{ type: 'task.markDone', params: {} }] })]), tasks: [{ id: 't1', title: 'Main', projectId: 'p_hub', tagIds: [], isDone: false }] });
    try {
      H.click(H.findButton(e.root, 'Run now'));
      await settle();
      const runbox = H.findAll(e.root, (n) => (n.className || '').includes('spa-runbox'))[0];
      assert.ok(runbox, 'target picker opened');
      const runBtn = H.findButton(runbox, 'Run now');
      H.click(runBtn);
      await settle();
      assert.ok(H.textOf(runbox).includes('This automation needs a target task.'), H.textOf(runbox));
      const select = H.findAll(runbox, (n) => n.tagName === 'SELECT')[0];
      e.api._focusedTask = { id: 't1', title: 'Main', projectId: 'p_hub', tagIds: [], isDone: false };
      H.change(select, '__focused__');
      H.click(runBtn);
      await settle();
      assert.ok(H.textOf(runbox).includes('Run result: ok'), H.textOf(runbox));
      assert.equal(e.api.calls.updateTask.length, 1);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 12: builder rejects save when the name is missing', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/builder/new');
      assert.ok(e.text().includes('When a task is created · Then (no actions yet)'));
      const nameInput = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') === 'Name')[0];
      H.change(nameInput, '');
      H.click(H.findButton(e.root, 'Save'));
      await settle();
      assert.match(e.text(), /name: is required/);
      assert.equal(e.api.synced.rules, undefined);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 13: builder saves a valid automation and returns to home', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/builder/new');
      const nameInput = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') === 'Name')[0];
      H.change(nameInput, 'My rule');
      await settle(2);
      const addSelect = H.findAll(e.root, (n) => n.tagName === 'SELECT' && Array.from(n.options || []).some((o) => o.value === 'task.markDone'))[0];
      H.change(addSelect, 'task.markDone');
      await settle(2);
      H.click(H.findButton(e.root, 'Add action'));
      await settle(2);
      assert.ok(e.text().includes('mark task done'));
      H.click(H.findButton(e.root, 'Save'));
      await settle();
      assert.equal(e.router.current().name, 'home');
      assert.equal(e.router.current().params.id, null);
      const rules = JSON.parse(e.api.synced.rules).rules;
      assert.equal(rules.length, 1);
      assert.equal(rules[0].name, 'My rule');
      assert.equal(rules[0].actions[0].type, 'task.markDone');
      assert.ok(e.text().includes('My rule'));
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 14: builder from template pre-fills the draft', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/builder/new?template=tag-lavoro-folder');
      assert.ok(e.text().includes('a task is created in folder "Lavoro" (including subfolders)'), e.text());
      assert.ok(e.text().includes('add tags: lavoro'));
      H.click(H.findButton(e.root, 'Save'));
      await settle();
      const rules = JSON.parse(e.api.synced.rules).rules;
      assert.equal(rules.length, 1);
      assert.equal(rules[0].trigger.type, 'folder.taskCreated');
      assert.equal(rules[0].trigger.params.folderId, 'f_lavoro');
      assert.equal(rules[0].actions[0].type, 'task.addTags');
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 15: builder edit loads the rule and changes the trigger preview', async () => {
    const e = await makeEnv({ synced: savedWith([makeRule({ id: 'r_edit0001', name: 'Editable' })]) });
    try {
      await e.nav('#/builder/r_edit0001');
      const nameInput = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') === 'Name')[0];
      assert.equal(nameInput.value, 'Editable');
      const triggerSelect = H.findAll(e.root, (n) => n.tagName === 'SELECT' && n.getAttribute('aria-label') === 'Trigger')[0];
      H.change(triggerSelect, 'manual.run');
      await settle(2);
      assert.ok(e.text().includes('When the automation is run manually'));
      H.click(H.findButton(e.root, 'Save'));
      await settle();
      const rules = JSON.parse(e.api.synced.rules).rules;
      assert.equal(rules[0].trigger.type, 'manual.run');
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 16: builder blocks run while dirty and allows dry run after save', async () => {
    const rule = makeRule({ id: 'r_run00001', name: 'Runnable', trigger: { type: 'manual.run', params: {} } });
    const e = await makeEnv({ synced: savedWith([rule]) });
    try {
      await e.nav('#/builder/r_run00001');
      const nameInput = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') === 'Name')[0];
      H.change(nameInput, 'Runnable edited');
      await settle(2);
      H.click(H.findButton(e.root, 'Dry run'));
      await settle(2);
      assert.match(e.text(), /Save the automation before running it\./);
      // reload state without dirty changes
      await e.nav('#/home');
      await e.nav('#/builder/r_run00001');
      H.click(H.findButton(e.root, 'Dry run'));
      await settle();
      assert.ok(e.text().includes('Run result: dry run'), e.text());
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 17: builder adds a NOT condition and the preview shows it', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/builder/new');
      const selects = H.findAll(e.root, (n) => n.tagName === 'SELECT');
      const condPick = selects.find((s) => Array.from(s.options || []).some((o) => o.value === 'task.title'));
      H.change(condPick, 'task.title');
      await settle(2);
      H.click(H.findButton(e.root, 'Add condition'));
      await settle(2);
      const row = H.findAll(e.root, (n) => (n.className || '').includes('spa-row') && (n.getAttribute('data-index') === '0'))[0];
      assert.ok(row);
      const valueInput = H.findAll(row, (n) => n.tagName === 'INPUT' && n.getAttribute('type') !== 'checkbox')[0];
      H.change(valueInput, 'urgent');
      await settle(2);
      assert.ok(e.text().includes('task title contains "urgent"'));
      const negate = H.findAll(row, (n) => n.tagName === 'INPUT' && n.getAttribute('type') === 'checkbox')[0];
      H.toggle(negate, true);
      await settle(2);
      assert.ok(e.text().includes('NOT task title contains "urgent"'), e.text());
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 18: builder requires explicit confirmation for irreversible actions', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/builder/new');
      const nameInput = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('aria-label') === 'Name')[0];
      H.change(nameInput, 'Delete rule');
      const actPick = H.findAll(e.root, (n) => n.tagName === 'SELECT' && Array.from(n.options || []).some((o) => o.value === 'task.delete'))[0];
      H.change(actPick, 'task.delete');
      await settle(2);
      H.click(H.findButton(e.root, 'Add action'));
      await settle(2);
      assert.match(e.text(), /irreversible actions \(task\.delete\)/);
      H.click(H.findButton(e.root, 'Save'));
      await settle(2);
      assert.match(e.text(), /Confirm irreversible actions before saving\./);
      assert.equal(e.api.synced.rules, undefined);
      const box = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('type') === 'checkbox' && n.parentNode && H.textOf(n.parentNode).includes('I understand these actions cannot be undone.'))[0];
      assert.ok(box, 'confirmation checkbox present');
      H.toggle(box, true);
      await settle(2);
      H.click(H.findButton(e.root, 'Save'));
      await settle();
      const rules = JSON.parse(e.api.synced.rules).rules;
      assert.equal(rules[0].actions[0].type, 'task.delete');
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 19: templates view lists templates and Use template opens the builder', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/templates');
      const cards = H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && n.getAttribute('data-template'));
      assert.equal(cards.length, 7);
      assert.ok(e.text().includes('Tag tasks in the Lavoro folder'));
      H.click(H.findButton(e.root, 'Use template'));
      await settle();
      assert.equal(e.router.current().name, 'builder');
      assert.equal(e.router.current().params.id, 'new');
      assert.equal(e.router.current().params.query.template, 'tag-lavoro-folder');
      assert.ok(e.text().includes('a task is created in folder "Lavoro"'));
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 20: history lists runs, expands actions and clears', async () => {
    const rule = makeRule({
      id: 'r_hist0001',
      name: 'Hist rule',
      trigger: { type: 'manual.run', params: {} },
      actions: [{ type: 'ui.snack', params: { message: 'x', snackType: 'SUCCESS' } }],
    });
    const e = await makeEnv({ synced: savedWith([rule]) });
    try {
      await e.api.sendMessage({ type: 'automations:run', payload: { id: 'r_hist0001', mode: 'dry' } });
      await e.nav('#/history');
      assert.match(e.text(), /Hist rule/);
      assert.match(e.text(), /dry run/);
      const actionsBtn = H.findButton(e.root, 'Actions (1) ▸');
      H.click(actionsBtn);
      await settle(2);
      assert.ok(e.text().includes('ui.snack'));
      H.click(H.findButton(e.root, 'Clear history'));
      await settle(2);
      H.click(H.findButton(e.root, 'Confirm'));
      await settle();
      assert.match(e.text(), /No runs recorded yet\./);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 21: history filters by automation and stops polling on leave', async () => {
    const ruleA = makeRule({ id: 'r_ha000001', name: 'Rule A', trigger: { type: 'manual.run', params: {} } });
    const ruleB = makeRule({ id: 'r_hb000001', name: 'Rule B', trigger: { type: 'manual.run', params: {} } });
    const e = await makeEnv({ synced: savedWith([ruleA, ruleB]) });
    try {
      await e.api.sendMessage({ type: 'automations:run', payload: { id: 'r_ha000001', mode: 'dry' } });
      await e.api.sendMessage({ type: 'automations:run', payload: { id: 'r_ha000001', mode: 'dry' } });
      await e.api.sendMessage({ type: 'automations:run', payload: { id: 'r_hb000001', mode: 'dry' } });
      await e.nav('#/history');
      assert.equal(H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-history-row')).length, 3);
      const filter = H.findAll(e.root, (n) => n.tagName === 'SELECT' && n.getAttribute('aria-label') === 'Automation')[0];
      H.change(filter, 'r_hb000001');
      await settle();
      assert.equal(H.findAll(e.root, (n) => n.tagName === 'ARTICLE' && (n.className || '').includes('spa-history-row')).length, 1);
      assert.equal(typeof e.UI.views.history.poll, 'object');
      await e.nav('#/home');
      assert.equal(e.UI.views.history.poll, null);
      assert.equal(e.UI.views.history.alive, false);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 22: diagnostics shows folders, storage and enables the action log', async () => {
    const e = await makeEnv();
    try {
      await e.nav('#/diagnostics');
      assert.match(e.text(), /Folders loaded/);
      assert.match(e.text(), /No errors/);
      assert.match(e.text(), /active/);
      const actionCheck = H.findAll(e.root, (n) => n.tagName === 'INPUT' && n.getAttribute('type') === 'checkbox' && n.parentNode && H.textOf(n.parentNode) === 'Action log (experimental)')[0];
      assert.ok(actionCheck, 'action log toggle present');
      H.toggle(actionCheck, true);
      await settle();
      e.api.synced.settings = e.api.synced.settings || '';
      assert.equal(JSON.parse(e.api.synced.settings).actionLog, true);
      await e.fireHook('action', { action: { type: '[Project] Update Project' } });
      await e.nav('#/home');
      await e.nav('#/diagnostics');
      assert.ok(e.text().includes('[Project] Update Project'));
      H.click(H.findButton(e.root, 'Reload folders'));
      await settle();
      assert.match(e.text(), /Folders loaded/);
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 23: router falls back to home for unknown hashes and parses query strings', async () => {
    const e = await makeEnv();
    try {
      const parsed = e.UI.router.parseHash('#/builder/new?template=tag-lavoro-folder');
      assert.deepEqual(plain(parsed), { name: 'builder', params: { id: 'new', query: { template: 'tag-lavoro-folder' } } });
      await e.nav('#/unknown-route');
      assert.equal(e.router.current().name, 'home');
      assert.ok(e.text().includes('No automations yet'));
      assert.ok(e.text().includes('Sp-Automations'));
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 24: dataChanged hook refreshes the visible view after host reload', async () => {
    const e = await makeEnv();
    try {
      assert.match(e.text(), /No automations yet/);
      e.api.synced.rules = JSON.stringify({ schemaVersion: 2, rules: [makeRule({ name: 'From sync' })] });
      await e.fireHook('persistedDataChanged', {});
      await settle();
      await e.fireHook('dataChanged', {});
      await new Promise((r) => setTimeout(r, 650));
      await settle();
      assert.ok(e.text().includes('From sync'), e.text());
    } finally {
      await e.destroy();
    }
  });

  t.test('e2e 25: built dist/plugin.js boots in a sandbox, serves commands and unloads cleanly', async () => {
    execFileSync(process.execPath, [path.join(ROOT, 'tools/build.js')], { cwd: ROOT, stdio: 'pipe' });
    const code = fs.readFileSync(path.join(ROOT, 'dist/plugin.js'), 'utf8');
    const api = new FakePluginAPI({ tasks: [{ id: 't1', title: 'T', projectId: 'p_hub', tagIds: [], isDone: false }] });
    const sandbox = {
      plugin: api,
      PluginAPI: api,
      indexedDB: createFakeIdb(),
      localStorage: makeMemoryStorage(),
      console: { log() {}, error() {}, warn() {} },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      TextEncoder,
      Date,
      URL,
    };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'plugin.js' });
    await api.runReady();
    assert.ok(api.hooks.taskCreated && api.hooks.taskCreated.length === 1);
    const res = await api.sendMessage({ type: 'automations:get', payload: {} });
    assert.equal(res.ok, true);
    assert.deepEqual(plain(res.automations), []);
    const saved = await api.sendMessage({
      type: 'automations:save',
      payload: { automation: makeRule({ id: 'r_bundle001', name: 'Bundled' }) },
    });
    assert.equal(saved.ok, true);
    assert.equal(JSON.parse(api.synced.rules).rules.length, 1);
    await api.runUnload();
    assert.equal(api.calls.unregisteredShortcuts.length, 0);
  });
};

module.exports = suite;
module.exports.makeEnv = makeEnv;
