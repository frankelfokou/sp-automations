'use strict';

const assert = require('node:assert/strict');
const { loadHost, FakePluginAPI, createFakeIdb, makeMemoryStorage, plain, flush } = require('../harness');

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

module.exports = async function (t) {
  const SpA = loadHost({ includeApp: true });

  const rule = (over = {}) => ({
    id: 'r_msg00001',
    name: 'Rule',
    isEnabled: true,
    trigger: { type: 'task.created', params: { scope: 'any' } },
    conditions: { combinator: 'all', items: [] },
    actions: [{ type: 'ui.snack', params: { message: 'Hi', snackType: 'SUCCESS' } }],
    options: { onError: 'continue', maxPerMinute: 20 },
    meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
    ...over,
  });

  // ---------- Router ----------
  t.test('messaging: router rejects unknown command with EN error', async () => {
    const router = SpA.messaging.createRouter({});
    await assert.rejects(() => router.handle({ type: 'does:notexist' }), /Unknown command/);
  });

  t.test('messaging: router validates payload shape', async () => {
    const router = SpA.messaging.createRouter({ 'automations:delete': async () => ({ ok: true }) });
    await assert.rejects(() => router.handle({ type: 'automations:delete', payload: {} }), /id must be a non-empty string/);
    await assert.rejects(() => router.handle({ type: 'automations:delete', payload: { id: 42 } }), /id must be a non-empty string/);
    await assert.rejects(() => router.handle({ type: 'automations:delete', payload: 'x' }), /must be an object/);
  });

  t.test('messaging: router validates every known command has a handler contract', async () => {
    const router = SpA.messaging.createRouter({});
    const cmds = SpA.messaging.COMMANDS;
    assert.ok(Object.keys(cmds).length >= 17);
    for (const type of Object.keys(cmds)) {
      await assert.rejects(() => router.handle({ type, payload: {} }), (e) => {
        // either validation error or not-handled error, never a crash
        return /Invalid payload|Command is not handled/.test(e.message);
      });
    }
  });

  t.test('messaging: run mode validation', async () => {
    const router = SpA.messaging.createRouter({ 'automations:run': async () => ({ ok: true }) });
    await assert.rejects(() => router.handle({ type: 'automations:run', payload: { id: 'r1', mode: 'boom' } }), /mode must be/);
    await assert.rejects(() => router.handle({ type: 'automations:run', payload: { id: 'r1', targetTaskId: 5 } }), /targetTaskId must be a string/);
  });

  t.test('messaging: history:get limit bounds', async () => {
    const router = SpA.messaging.createRouter({ 'history:get': async () => ({ ok: true }) });
    await assert.rejects(() => router.handle({ type: 'history:get', payload: { limit: 0 } }), /limit must be an integer/);
    await assert.rejects(() => router.handle({ type: 'history:get', payload: { limit: 501 } }), /limit must be an integer/);
    await assert.rejects(() => router.handle({ type: 'history:get', payload: { limit: 1.5 } }), /limit must be an integer/);
  });

  t.test('messaging: storage:import requires data and accepts text/array/object', async () => {
    let called = 0;
    const router = SpA.messaging.createRouter({ 'storage:import': async (p) => { called += 1; return { ok: true, data: p.data }; } });
    await assert.rejects(() => router.handle({ type: 'storage:import', payload: {} }), /data is required/);
    await router.handle({ type: 'storage:import', payload: { data: '[]' } });
    await router.handle({ type: 'storage:import', payload: { data: [] } });
    await router.handle({ type: 'storage:import', payload: { data: { schemaVersion: 2, rules: [] } } });
    assert.equal(called, 3);
  });

  // ---------- App wiring ----------
  function bootApp(opts = {}) {
    let clock = opts.clock || Date.parse('2026-12-19T12:00:00');
    const now = () => clock;
    const api = new FakePluginAPI({
      tasks: opts.tasks || [],
      synced: opts.synced || {},
      idb: opts.idb,
      counters: opts.counters || {},
    });
    const store = makeMemoryStorage();
    const app = SpA.app.start(api, {
      indexedDB: opts.indexedDB || createFakeIdb(opts.idb),
      localStorage: store,
      now,
      setTimeout: opts.setTimeout || setTimeout,
      clearTimeout: opts.clearTimeout || clearTimeout,
    });
    return {
      api,
      app,
      store,
      getClock: () => clock,
      setClock: (v) => { clock = v; },
    };
  }

  t.test('app: startup registers hooks, header button, message handler, onReady/onUnload', async () => {
    const b = bootApp();
    assert.ok(b.api.hooks.taskCreated && b.api.hooks.taskCreated.length === 1);
    assert.ok(b.api.hooks.taskUpdate);
    assert.ok(b.api.hooks.taskDelete);
    assert.ok(b.api.hooks.taskComplete);
    assert.ok(b.api.hooks.currentTaskChange);
    assert.ok(b.api.hooks.projectListUpdate);
    assert.ok(b.api.hooks.workContextChange);
    assert.ok(b.api.hooks.dayChange);
    assert.ok(b.api.hooks.finishDay);
    assert.ok(b.api.hooks.persistedDataChanged);
    assert.ok(b.api.hooks.dataChanged);
    assert.equal(b.api.calls.headerButtons.length, 1);
    assert.equal(b.api.calls.headerButtons[0].label, 'Sp-Automations');
    assert.equal(typeof b.api.messageHandler, 'function');
    assert.equal(typeof b.api.ready, 'function');
    assert.equal(typeof b.api.unload, 'function');
    await b.api.runReady();
    assert.equal(b.app._internal.isReady(), true);
    b.app.stop();
  });

  t.test('app: onReady loads saved rules and answers automations:get', async () => {
    const synced = { rules: JSON.stringify({ schemaVersion: 2, rules: [rule()] }) };
    const b = bootApp({ synced });
    await b.api.runReady();
    const res = await b.api.sendMessage({ type: 'automations:get', payload: {} });
    assert.equal(res.ok, true);
    assert.equal(res.automations.length, 1);
    assert.equal(res.automations[0].name, 'Rule');
    assert.equal(res.corrupt, false);
  });

  t.test('app: automations:save persists and reloads rule; invalid rule rejected with EN errors', async () => {
    const b = bootApp();
    await b.api.runReady();
    const bad = await b.api.sendMessage({ type: 'automations:save', payload: { automation: { ...rule(), name: '' } } });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.length > 0);
    assert.match(bad.errors.join(' '), /name/);
    const badId = await b.api.sendMessage({ type: 'automations:save', payload: { automation: rule({ id: '' }) } });
    assert.equal(badId.ok, false);
    const saved = await b.api.sendMessage({ type: 'automations:save', payload: { automation: rule({ id: 'r_newrule01' }) } });
    assert.equal(saved.ok, true);
    assert.equal(saved.automation.id, 'r_newrule01');
    assert.equal(JSON.parse(b.api.synced.rules).rules.length, 1);
  });

  t.test('app: saving an automation with an irreversible action requires confirmIrreversible', async () => {
    const b = bootApp();
    await b.api.runReady();
    const r = rule({ actions: [{ type: 'task.delete', params: {} }] });
    const first = await b.api.sendMessage({ type: 'automations:save', payload: { automation: r } });
    assert.equal(first.ok, false);
    assert.equal(first.code, 'IRREVERSIBLE_ACTIONS');
    assert.ok(first.irreversible.includes('task.delete'));
    const second = await b.api.sendMessage({ type: 'automations:save', payload: { automation: r, confirmIrreversible: true } });
    assert.equal(second.ok, true);
  });

  t.test('app: delete/duplicate/toggle round trip', async () => {
    const synced = { rules: JSON.stringify({ schemaVersion: 2, rules: [rule()] }) };
    const b = bootApp({ synced });
    await b.api.runReady();
    const dup = await b.api.sendMessage({ type: 'automations:duplicate', payload: { id: 'r_msg00001' } });
    assert.equal(dup.ok, true);
    assert.notEqual(dup.automation.id, 'r_msg00001');
    assert.match(dup.automation.name, /copy/);
    const toggled = await b.api.sendMessage({ type: 'automations:toggle', payload: { id: 'r_msg00001', isEnabled: false } });
    assert.equal(toggled.ok, true);
    assert.equal(toggled.isEnabled, false);
    const del = await b.api.sendMessage({ type: 'automations:delete', payload: { id: 'r_msg00001' } });
    assert.equal(del.ok, true);
    const missing = await b.api.sendMessage({ type: 'automations:delete', payload: { id: 'r_nope0001' } });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /not found/);
    const list = await b.api.sendMessage({ type: 'automations:get', payload: {} });
    assert.equal(list.automations.length, 1);
    assert.equal(list.automations[0].id, dup.automation.id);
  });

  t.test('app: taskCreated hook runs matching automation and snack is shown', async () => {
    const synced = { rules: JSON.stringify({ schemaVersion: 2, rules: [rule()] }) };
    const b = bootApp({ synced });
    await b.api.runReady();
    await b.api.emitHook('taskCreated', { task: { id: 't1', title: 'T', projectId: 'p_hub', tagIds: [], isDone: false } });
    await wait(5);
    assert.equal(b.api.calls.showSnack.length, 1);
    assert.equal(b.api.calls.showSnack[0].msg, 'Hi');
    const hist = await b.api.sendMessage({ type: 'history:get', payload: {} });
    assert.equal(hist.entries.length, 1);
    assert.equal(hist.entries[0].outcome, 'ok');
  });

  t.test('app: hook is ignored before ready and tasks actions reflect saved state', async () => {
    const synced = { rules: JSON.stringify({ schemaVersion: 2, rules: [rule({ actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }] })] }) };
    const b = bootApp({ synced, tasks: [{ id: 't1', title: 'T', projectId: 'p_hub', tagIds: [], isDone: false }] });
    await b.api.emitHook('taskCreated', { task: { id: 't1', title: 'T', projectId: 'p_hub', tagIds: [] } });
    await wait(5);
    assert.equal(b.api.calls.updateTask.length, 0);
    await b.api.runReady();
    await b.api.emitHook('taskCreated', { task: { id: 't1', title: 'T', projectId: 'p_hub', tagIds: [] } });
    await wait(5);
    assert.equal(b.api.calls.updateTask.length, 1);
  });

  t.test('app: automations:run dry mode makes no writes and records history', async () => {
    const synced = {
      rules: JSON.stringify({ schemaVersion: 2, rules: [rule({ trigger: { type: 'manual.run', params: {} }, actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }] })] }),
    };
    const b = bootApp({ synced, tasks: [{ id: 't1', title: 'T', projectId: 'p_hub', tagIds: [], isDone: false }] });
    await b.api.runReady();
    const res = await b.api.sendMessage({ type: 'automations:run', payload: { id: 'r_msg00001', mode: 'dry', targetTaskId: 't1' } });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'dry');
    assert.equal(b.api.calls.updateTask.length, 0);
    const run = await b.api.sendMessage({ type: 'automations:run', payload: { id: 'r_msg00001', mode: 'run', targetTaskId: 't1' } });
    assert.equal(run.ok, true);
    assert.equal(b.api.calls.updateTask.length, 1);
    const missing = await b.api.sendMessage({ type: 'automations:run', payload: { id: 'r_msg00001', targetTaskId: 'nope' } });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /Target task not found/);
  });

  t.test('app: history clear and rerun', async () => {
    const synced = { rules: JSON.stringify({ schemaVersion: 2, rules: [rule()] }) };
    const b = bootApp({ synced, tasks: [{ id: 't1', title: 'T', projectId: 'p_hub', tagIds: [], isDone: false }] });
    await b.api.runReady();
    await b.api.emitHook('taskCreated', { task: { id: 't1', title: 'T', projectId: 'p_hub', tagIds: [] } });
    await wait(5);
    const list1 = await b.api.sendMessage({ type: 'history:get', payload: {} });
    assert.equal(list1.entries.length, 1);
    const rerun = await b.api.sendMessage({ type: 'history:rerun', payload: { entryId: list1.entries[0].id } });
    assert.equal(rerun.ok, true);
    assert.equal(rerun.outcome, 'ok');
    const okRuleHist = await b.api.sendMessage({ type: 'automations:run', payload: { id: 'r_msg00001', targetTaskId: 't1' } });
    assert.equal(okRuleHist.ok, true);
    const hist2 = await b.api.sendMessage({ type: 'history:get', payload: {} });
    const rerun2 = await b.api.sendMessage({ type: 'history:rerun', payload: { entryId: hist2.entries[0].id } });
    assert.equal(rerun2.ok, true);
    const cleared = await b.api.sendMessage({ type: 'history:clear', payload: {} });
    assert.equal(cleared.ok, true);
    const empty = await b.api.sendMessage({ type: 'history:get', payload: {} });
    assert.equal(empty.entries.length, 0);
  });

  t.test('app: diag:get reports folders, storage, scheduler, actionLog', async () => {
    const b = bootApp();
    await b.api.runReady();
    const diag = await b.api.sendMessage({ type: 'diag:get', payload: {} });
    assert.equal(diag.ok, true);
    assert.equal(diag.version, '1.0.0');
    assert.equal(diag.folders.ok, true);
    assert.equal(diag.foldersList.length >= 2, true);
    assert.equal(diag.scheduler.active, true);
    assert.equal(diag.actionLog.enabled, false);
  });

  t.test('app: diag:actionlog enables the action hook opt-in', async () => {
    const b = bootApp();
    await b.api.runReady();
    assert.equal(b.api.hooks.action, undefined);
    const res = await b.api.sendMessage({ type: 'diag:actionlog', payload: { enabled: true } });
    assert.equal(res.ok, true);
    assert.equal(b.api.hooks.action.length, 1);
    await b.api.emitHook('action', { action: { type: '[Project] Update Project' } });
    const diag = await b.api.sendMessage({ type: 'diag:get', payload: {} });
    assert.equal(diag.actionLog.enabled, true);
    assert.ok(diag.actionLog.seen.includes('[Project] Update Project'));
  });

  t.test('app: storage export/import commands', async () => {
    const synced = { rules: JSON.stringify({ schemaVersion: 2, rules: [rule()] }) };
    const b = bootApp({ synced });
    await b.api.runReady();
    const exp = await b.api.sendMessage({ type: 'storage:export', payload: {} });
    assert.equal(exp.ok, true);
    assert.equal(exp.payload.rules.length, 1);
    const b2 = bootApp();
    await b2.api.runReady();
    const imp = await b2.api.sendMessage({ type: 'storage:import', payload: { data: exp.payload } });
    assert.equal(imp.ok, true);
    assert.equal(imp.imported, 1);
    assert.equal(JSON.parse(b2.api.synced.rules).rules.length, 1);
    const dl = await b2.api.sendMessage({ type: 'download:export', payload: { filename: 'sp-automations.json', data: JSON.stringify(exp.payload) } });
    assert.equal(dl.ok, true);
    assert.equal(b2.api.calls.downloadFile.length, 1);
  });

  t.test('app: shortcut trigger registers on save, unregisters on delete', async () => {
    const b = bootApp();
    await b.api.runReady();
    const sr = rule({ id: 'r_sc000001', name: 'Quick', trigger: { type: 'shortcut.run', params: {} } });
    const saved = await b.api.sendMessage({ type: 'automations:save', payload: { automation: sr } });
    assert.equal(saved.ok, true);
    assert.equal(b.api.calls.shortcuts.length, 1);
    assert.equal(b.api.calls.shortcuts[0].id, 'sp-automations:r_sc000001');
    const s = b.app._internal;
    await b.api.sendMessage({ type: 'automations:delete', payload: { id: 'r_sc000001' } });
    assert.ok(b.api.calls.unregisteredShortcuts.includes('sp-automations:r_sc000001'));
    assert.equal(s.isReady(), true);
  });

  t.test('app: persistedDataChanged reloads rules from storage', async () => {
    const b = bootApp();
    await b.api.runReady();
    b.api.synced.rules = JSON.stringify({ schemaVersion: 2, rules: [rule({ name: 'From sync' })] });
    await b.api.emitHook('persistedDataChanged', { keys: ['rules'] });
    await wait(50);
    const res = await b.api.sendMessage({ type: 'automations:get', payload: {} });
    assert.equal(res.automations.length, 1);
    assert.equal(res.automations[0].name, 'From sync');
  });

  t.test('app: dataChanged refreshes folders debounced without throwing', async () => {
    let calls = 0;
    const idb = createFakeIdb();
    const wrapped = {
      databases: () => { calls += 1; return idb.databases(); },
      open: (n) => idb.open(n),
    };
    const b = bootApp({ indexedDB: wrapped });
    await b.api.runReady();
    const before = calls;
    await b.api.emitHook('dataChanged', {});
    await b.api.emitHook('dataChanged', {});
    await wait(600);
    assert.equal(calls, before + 1);
  });

  t.test('app: onUnload tears down scheduler, shortcuts and timers without throwing', async () => {
    const synced = { rules: JSON.stringify({ schemaVersion: 2, rules: [rule({ id: 'r_sc000002', trigger: { type: 'shortcut.run', params: {} } })] }) };
    const b = bootApp({ synced });
    await b.api.runReady();
    await b.api.runUnload();
    assert.equal(b.app._internal.scheduler.isActive(), false);
    assert.ok(b.api.calls.unregisteredShortcuts.includes('sp-automations:r_sc000002'));
    assert.equal(b.app._internal.isReady(), false);
  });

  t.test('app: unknown message command rejects with EN error through plugin message handler', async () => {
    const b = bootApp();
    await b.api.runReady();
    await assert.rejects(() => b.api.sendMessage({ type: 'nope', payload: {} }), /Unknown command: nope/);
  });

  t.test('app: folders unavailable is surfaced in diagnostics, app still boots', async () => {
    const b = bootApp({ indexedDB: createFakeIdb({ mode: 'unavailable' }) });
    await b.api.runReady();
    const diag = await b.api.sendMessage({ type: 'diag:get', payload: {} });
    assert.equal(diag.ok, true);
    assert.equal(diag.folders.ok, false);
    assert.ok(diag.folders.error);
  });
};
