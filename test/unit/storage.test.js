'use strict';

const assert = require('node:assert/strict');
const { loadHost, FakePluginAPI, makeMemoryStorage, plain } = require('../harness');

module.exports = async function (t) {
  const SpA = loadHost();
  const regs = { triggers: SpA.triggers, conditions: SpA.conditions, actions: SpA.actions };
  const NOW = Date.parse('2026-12-19T12:00:00');

  const validRule = (over = {}) => ({
    id: 'r_abc12345',
    name: 'Rule',
    isEnabled: true,
    trigger: { type: 'task.created', params: { scope: 'any' } },
    conditions: { combinator: 'all', items: [] },
    actions: [{ type: 'ui.snack', params: { message: 'Hi', snackType: 'SUCCESS' } }],
    options: { onError: 'continue', maxPerMinute: 20 },
    meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
    ...over,
  });

  function fakeTimers() {
    let cur = NOW;
    const timers = new Map();
    let seq = 0;
    const delays = [];
    return {
      now: () => cur,
      setTimeout: (fn, ms) => {
        const id = ++seq;
        delays.push(ms);
        timers.set(id, { at: cur + ms, fn });
        return id;
      },
      clearTimeout: (id) => timers.delete(id),
      advance(ms) {
        const target = cur + ms;
        for (;;) {
          let best = null;
          for (const [id, t] of timers) if (t.at <= target && (!best || t.at < best.t.at)) best = { id, t };
          if (!best) break;
          timers.delete(best.id);
          cur = best.t.at;
          best.t.fn();
        }
        cur = target;
      },
      delays,
      pending: () => timers.size,
      setNow: (v) => { cur = v; },
    };
  }

  function makeStorage(synced, opts = {}) {
    const ft = opts.ft || fakeTimers();
    const api = new FakePluginAPI({ synced: synced || {} });
    const storage = SpA.storage.create({
      api,
      now: opts.now || ft.now,
      setTimeout: opts.setTimeout || (opts.realTimer ? undefined : ft.setTimeout),
      clearTimeout: opts.clearTimeout || (opts.realTimer ? undefined : ft.clearTimeout),
      flushDelay: opts.flushDelay,
    });
    return { api, storage, ft };
  }

  t.test('storage: load empty returns defaults and no errors', async () => {
    const { storage } = makeStorage();
    const res = await storage.load(regs);
    assert.equal(res.errors.length, 0);
    assert.deepEqual(plain(res.doc), { schemaVersion: 2, rules: [] });
    assert.deepEqual(plain(res.settings), { language: 'en', catchUp: false, actionLog: false });
    assert.deepEqual(plain(res.schedState), { lastRuns: {} });
    assert.equal(storage.hasCorrupt(), false);
  });
  t.test('storage: load valid rules/settings/sched-state', async () => {
    const rule = validRule();
    const { storage } = makeStorage({
      rules: JSON.stringify({ schemaVersion: 2, rules: [rule] }),
      settings: JSON.stringify({ language: 'en', catchUp: true, actionLog: true }),
      'sched-state': JSON.stringify({ lastRuns: { 'daily:r_abc12345': '2026-12-19 09:00' }, lastLogicalDay: '2026-12-19' }),
    });
    const res = await storage.load(regs);
    assert.equal(res.errors.length, 0);
    assert.equal(res.doc.rules.length, 1);
    assert.equal(res.settings.catchUp, true);
    assert.equal(res.settings.actionLog, true);
    assert.equal(res.schedState.lastRuns['daily:r_abc12345'], '2026-12-19 09:00');
    assert.equal(res.schedState.lastLogicalDay, '2026-12-19');
  });
  t.test('storage: corrupted rules JSON yields visible error and empty doc', async () => {
    const { storage } = makeStorage({ rules: '{broken' });
    const res = await storage.load(regs);
    assert.ok(res.errors.some((e) => /corrupted/.test(e)));
    assert.equal(res.doc.rules.length, 0);
    assert.equal(storage.hasCorrupt(), true);
  });
  t.test('storage: invalid doc schema yields visible errors and disables rules', async () => {
    const bad = validRule({ trigger: { type: 'nope', params: {} } });
    const { storage } = makeStorage({ rules: JSON.stringify({ schemaVersion: 2, rules: [bad] }) });
    const res = await storage.load(regs);
    assert.ok(res.errors.length > 0);
    assert.equal(res.doc.rules.length, 0);
    assert.equal(storage.hasCorrupt(), true);
  });
  t.test('storage: invalid settings fall back to defaults with error', async () => {
    const { storage } = makeStorage({ settings: JSON.stringify({ language: 'it', catchUp: 'yes' }) });
    const res = await storage.load(regs);
    assert.ok(res.errors.some((e) => /Settings/.test(e)));
    assert.equal(res.settings.language, 'en');
    assert.equal(res.settings.catchUp, false);
  });
  t.test('storage: invalid scheduler state falls back', async () => {
    const { storage } = makeStorage({ 'sched-state': 'not json' });
    const res = await storage.load(regs);
    assert.ok(res.errors.some((e) => /Scheduler state/.test(e)));
    assert.deepEqual(plain(res.schedState), { lastRuns: {} });
  });
  t.test('storage: exportPayload includes schemaVersion, exportedAt, rules, settings', async () => {
    const { storage } = makeStorage({ rules: JSON.stringify({ schemaVersion: 2, rules: [validRule()] }) });
    await storage.load(regs);
    const p = storage.exportPayload();
    assert.equal(p.schemaVersion, 2);
    assert.equal(new Date(p.exportedAt).getTime(), NOW);
    assert.equal(p.rules.length, 1);
    assert.equal(p.settings.language, 'en');
  });
  t.test('storage: import v2 export preserves ids and applies settings', async () => {
    const f = fakeTimers();
    const { storage, api } = makeStorage({}, { ft: f });
    await storage.load(regs);
    const payload = JSON.stringify({
      schemaVersion: 2,
      rules: [validRule({ id: 'r_xyz12345' })],
      settings: { language: 'en', catchUp: true, actionLog: false },
    });
    const res = storage.importData(regs, payload);
    assert.equal(res.ok, true);
    assert.equal(res.imported.length, 1);
    assert.equal(res.imported[0].id, 'r_xyz12345');
    assert.equal(res.skipped.length, 0);
    assert.equal(res.settingsApplied, true);
    assert.equal(storage.getSettings().catchUp, true);
    assert.equal(storage.getDoc().rules.length, 1);
  });
  t.test('storage: import invalid JSON returns error', async () => {
    const { storage } = makeStorage();
    await storage.load(regs);
    const res = storage.importData(regs, '{not json');
    assert.equal(res.ok, false);
    assert.match(res.errors[0], /not valid JSON/);
  });
  t.test('storage: import v2 reports skipped invalid rules', async () => {
    const { storage } = makeStorage();
    await storage.load(regs);
    const badRule = validRule({ id: 'r_bad00001', actions: [] });
    const res = storage.importData(regs, { schemaVersion: 2, rules: [validRule(), badRule] });
    assert.equal(res.ok, true);
    assert.equal(res.imported.length, 1);
    assert.equal(res.skipped.length, 1);
    assert.ok(res.skipped[0].reason.length > 0);
  });
  t.test('storage: import collision assigns a fresh id', async () => {
    const { storage } = makeStorage({ rules: JSON.stringify({ schemaVersion: 2, rules: [validRule()] }) });
    await storage.load(regs);
    const res = storage.importData(regs, { schemaVersion: 2, rules: [validRule()] });
    assert.equal(res.ok, true);
    assert.equal(res.imported.length, 1);
    assert.notEqual(res.imported[0].id, 'r_abc12345');
    assert.equal(storage.getDoc().rules.length, 2);
  });
  t.test('storage: v1 array migration maps triggers/conditions/actions and drops webhook with report', () => {
    const v1 = [
      {
        id: 'old1', name: 'Old tag rule', isEnabled: true,
        trigger: { type: 'taskCreated' },
        conditions: [{ type: 'titleContains', value: 'urgent', isRegex: true }, { type: 'hasTag', value: 'lavoro' }],
        actions: [{ type: 'addTag', value: 'urgent' }, { type: 'displaySnack', value: 'Tagged!' }],
      },
      {
        id: 'old2', name: 'Hook only', isEnabled: true,
        trigger: { type: 'taskCompleted' },
        conditions: [],
        actions: [{ type: 'webhook', value: 'https://example.com/hook' }],
      },
    ];
    const mig = SpA.storage.migrateV1(v1, regs);
    assert.equal(mig.ok, true);
    assert.equal(mig.rules.length, 1);
    assert.equal(mig.rules[0].trigger.type, 'task.created');
    assert.equal(mig.rules[0].conditions.items[0].type, 'task.title');
    assert.equal(mig.rules[0].conditions.items[0].params.match, 'regex');
    assert.equal(mig.rules[0].conditions.items[1].type, 'task.tags');
    assert.equal(mig.rules[0].actions[0].type, 'task.addTags');
    assert.equal(mig.rules[0].actions[1].type, 'ui.snack');
    assert.equal(mig.skipped.length, 1);
    assert.match(mig.skipped[0].reason, /webhook/i);
  });
  t.test('storage: v1 timeBased/started/stopped/weekday mapping', () => {
    const v1 = [{
      id: 'old3', name: 'Friday', isEnabled: true,
      trigger: { type: 'timeBased', value: '9:00' },
      conditions: [{ type: 'weekdayIs', value: 'Friday, Mon' }],
      actions: [{ type: 'moveToProject', value: 'p_hub' }],
    }, {
      id: 'old4', name: 'Timers', isEnabled: true,
      trigger: { type: 'taskStarted' }, conditions: [], actions: [{ type: 'deleteTask', value: '' }],
    }];
    const mig = SpA.storage.migrateV1(v1, regs);
    assert.equal(mig.ok, true);
    assert.equal(mig.rules.length, 2);
    assert.equal(mig.rules[0].trigger.type, 'time.daily');
    assert.equal(mig.rules[0].trigger.params.time, '09:00');
    assert.deepEqual(plain(mig.rules[0].conditions.items[0].params.weekdays), [5, 1]);
    assert.equal(mig.rules[0].actions[0].type, 'task.moveToProject');
    assert.equal(mig.rules[1].trigger.type, 'task.trackingStarted');
    assert.equal(mig.rules[1].actions[0].type, 'task.delete');
  });
  t.test('storage: v1 unsupported trigger/condition/action reported with index', () => {
    const mig = SpA.storage.migrateV1([
      { id: 'a', name: 'A', isEnabled: true, trigger: { type: 'nope' }, conditions: [], actions: [{ type: 'displaySnack', value: 'x' }] },
      { id: 'b', name: 'B', isEnabled: true, trigger: { type: 'taskCreated' }, conditions: [{ type: 'weird' }], actions: [{ type: 'displaySnack', value: 'x' }] },
      { id: 'c', name: 'C', isEnabled: true, trigger: { type: 'taskCreated' }, conditions: [], actions: [{ type: 'weird' }] },
    ], regs);
    assert.equal(mig.rules.length, 0);
    assert.equal(mig.skipped.length, 3);
    assert.ok(mig.skipped.every((s) => typeof s.reason === 'string'));
  });
  t.test('storage: v1 import through importData merges and marks dirty', async () => {
    const { storage } = makeStorage();
    await storage.load(regs);
    const res = storage.importData(regs, [{
      id: 'old1', name: 'Old', isEnabled: true, trigger: { type: 'taskCreated' }, conditions: [], actions: [{ type: 'displaySnack', value: 'Hi' }],
    }]);
    assert.equal(res.ok, true);
    assert.equal(res.imported.length, 1);
    assert.equal(storage.getDoc().rules.length, 1);
  });
  t.test('storage: markRulesDirty debounces by 1200ms and batches writes', async () => {
    const f = fakeTimers();
    const { storage, api } = makeStorage({}, { ft: f });
    await storage.load(regs);
    storage.getDoc().rules.push(validRule());
    storage.markRulesDirty();
    storage.markRulesDirty();
    assert.equal(api.calls.persistDataSynced.length, 0);
    assert.deepEqual(f.delays, [1200, 1200]);
    f.advance(1200);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(api.calls.persistDataSynced.length, 1);
    assert.equal(api.calls.persistDataSynced[0].key, 'rules');
    assert.equal(JSON.parse(api.synced.rules).rules.length, 1);
  });
  t.test('storage: saveNow writes all dirty keys immediately', async () => {
    const f = fakeTimers();
    const { storage, api } = makeStorage({}, { ft: f });
    await storage.load(regs);
    storage.getDoc().rules.push(validRule());
    storage.markRulesDirty();
    storage.getSettings().catchUp = true;
    storage.markSettingsDirty();
    storage.getSchedState().lastRuns.x = 1;
    storage.markSchedDirty();
    const res = await storage.saveNow();
    assert.equal(res.ok, true);
    assert.deepEqual(api.calls.persistDataSynced.map((c) => c.key).sort(), ['rules', 'sched-state', 'settings']);
    assert.equal(f.pending(), 0);
  });
  t.test('storage: oversized blob fails save with visible error', async () => {
    const f = fakeTimers();
    const { storage, api } = makeStorage({}, { ft: f });
    await storage.load(regs);
    const big = validRule();
    big.name = 'Big';
    big.actions = [{ type: 'ui.snack', params: { message: 'x'.repeat(200), snackType: 'SUCCESS' } }];
    for (let i = 0; i < 100; i++) {
      const r = plain(big);
      r.id = 'r_big' + String(i).padStart(5, '0');
      storage.getDoc().rules.push(r);
    }
    // push raw extra blob to exceed 256 KB (bypass validation to simulate corrupt/huge doc)
    storage.getDoc().extraPadding = 'y'.repeat(270000);
    storage.markRulesDirty();
    const res = await storage.saveNow();
    assert.equal(res.ok, false);
    assert.ok(storage.getErrors().some((e) => /256 KB/.test(e)));
    assert.equal(api.calls.persistDataSynced.length, 0);
  });
  t.test('storage: above 192 KB emits warning', async () => {
    const { storage } = makeStorage();
    await storage.load(regs);
    storage.getDoc().extraPadding = 'y'.repeat(199000);
    const size = storage.sizeInfo();
    assert.equal(size.over, false);
    assert.equal(size.warn, true);
    storage.markRulesDirty();
    await storage.saveNow();
    assert.ok(storage.getWarnings().some((w) => /192 KB/.test(w)));
  });

  // History
  t.test('history: add/list newest-first and filter by automation', () => {
    const store = makeMemoryStorage();
    let now = 1000;
    const h = SpA.history.create({ storage: store, now: () => now });
    const e1 = h.add({ automationId: 'a', at: 1000, outcome: 'ok' });
    now = 2000;
    const e2 = h.add({ automationId: 'b', at: 2000, outcome: 'error' });
    now = 2000;
    const e3 = h.add({ automationId: 'a', at: 2000, outcome: 'ok' });
    assert.equal(e1.id.length > 0, true);
    const all = h.list();
    assert.equal(all.length, 3);
    assert.equal(all[0].id, e3.id);
    assert.equal(all[1].id, e2.id);
    assert.equal(h.list({ automationId: 'a' }).length, 2);
    assert.equal(h.list({ limit: 1 }).length, 1);
  });
  t.test('history: persistence roundtrip and get', () => {
    const store = makeMemoryStorage();
    const h = SpA.history.create({ storage: store, now: () => 1000 });
    const e = h.add({ automationId: 'a', at: 1000, outcome: 'ok', actions: [{ type: 'ui.snack', outcome: 'ok' }] });
    const h2 = SpA.history.create({ storage: store, now: () => 1000 });
    h2.load();
    assert.equal(h2.size(), 1);
    assert.equal(h2.get(e.id).automationId, 'a');
    assert.equal(h2.get('missing'), null);
  });
  t.test('history: corrupted storage resets with visible error', () => {
    const store = makeMemoryStorage();
    store.setItem('sp-automations:history', '{bad');
    const h = SpA.history.create({ storage: store, now: () => 1000 });
    const res = h.load();
    assert.equal(res.entries.length, 0);
    assert.ok(res.errors.some((e) => /corrupted/.test(e)));
    assert.equal(store.getItem('sp-automations:history'), '[]');
  });
  t.test('history: prune keeps max 500 and 7 day retention', () => {
    const store = makeMemoryStorage();
    let now = 10 * 24 * 3600 * 1000;
    const h = SpA.history.create({ storage: store, now: () => now });
    h.add({ automationId: 'old', at: now - 8 * 24 * 3600 * 1000, outcome: 'ok' });
    for (let i = 0; i < 510; i++) h.add({ automationId: 'a', at: now - 10 + i, outcome: 'ok' });
    assert.equal(h.size(), 500);
    h.clear();
    assert.equal(h.size(), 0);
    assert.equal(store.getItem('sp-automations:history'), '[]');
  });

  t.test('storage: load keeps the same schedState object identity (scheduler reference stays valid)', async () => {
    const { storage, api } = makeStorage({ 'sched-state': JSON.stringify({ lastRuns: { a: 1 } }) });
    await storage.load(regs);
    const ref = storage.getSchedState();
    assert.deepEqual(plain(ref), { lastRuns: { a: 1 } });
    api.synced['sched-state'] = JSON.stringify({ lastRuns: { b: 2 }, lastLogicalDay: '2026-12-20' });
    await storage.load(regs);
    assert.equal(storage.getSchedState(), ref, 'identity preserved');
    assert.deepEqual(plain(ref), { lastRuns: { b: 2 }, lastLogicalDay: '2026-12-20' });
  });
};
