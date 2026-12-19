'use strict';

const assert = require('node:assert/strict');
const { loadHost, FakePluginAPI, createFakeIdb, makeMemoryStorage, plain } = require('../harness');

const TREE = {
  projectTree: [
    {
      k: 'f',
      id: 'f_lavoro',
      name: 'Lavoro',
      children: [
        { k: 'p', id: 'p_hub' },
        { k: 'f', id: 'f_sub', name: 'Sub', children: [{ k: 'p', id: 'p_patch' }] },
      ],
    },
  ],
};

module.exports = async function (t) {
  const SpA = loadHost();

  const mkRule = (over = {}) =>
    SpA.schema.newRule(1000, Object.assign({
      id: 'r_rule0001',
      name: 'Rule',
      isEnabled: true,
      trigger: { type: 'task.created', params: { scope: 'any' } },
      conditions: { combinator: 'all', items: [] },
      actions: [{ type: 'ui.snack', params: { message: 'Hi' } }],
      options: { onError: 'continue', maxPerMinute: 20 },
    }, over));

  const task = (over = {}) => ({
    id: 't1', title: 'Task', notes: '', projectId: 'p_hub', tagIds: [], isDone: false, parentId: null, created: 1000, updated: 1000,
    ...over,
  });

  async function env(rules, opts = {}) {
    let clock = opts.now || Date.parse('2026-12-19T12:00:00');
    const api = new FakePluginAPI({
      tasks: opts.tasks || [],
      projects: opts.projects || [{ id: 'p_hub', title: 'Hub' }, { id: 'p_patch', title: 'Patch' }],
      tags: opts.tags || [{ id: 't_lavoro', title: 'lavoro' }, { id: 't_urgent', title: 'urgent' }],
      counters: opts.counters || {},
    });
    const folders = SpA.folders.createManager(createFakeIdb({ menuTree: TREE }));
    await folders.refresh(clock);
    const snapshot = SpA.snapshot.create();
    const history = SpA.history.create({ storage: makeMemoryStorage(), now: () => clock });
    history.load();
    const doc = { schemaVersion: 2, rules: rules.map(plain) };
    let changed = 0;
    const autoDisabled = [];
    const engine = SpA.engine.create({
      api,
      folders,
      snapshot,
      history,
      now: () => clock,
      todayStr: () => '2026-12-19',
      getRules: () => doc.rules,
      onChange: () => { changed += 1; },
      onAutoDisable: (r, c) => autoDisabled.push({ id: r.id, count: c }),
      getWorkContext: () => opts.workContext || { id: 'p_hub', type: 'PROJECT' },
    });
    return { api, folders, snapshot, history, doc, engine, autoDisabled, get changed() { return changed; }, setClock(v) { clock = v; }, getClock() { return clock; } };
  }

  t.test('engine: task created runs automation and records history + meta', async () => {
    const e = await env([mkRule()]);
    const runs = await e.engine.ingestHook('taskCreated', { task: task() });
    assert.equal(runs.length, 1);
    assert.equal(runs[0].outcome, 'ok');
    assert.deepEqual(plain(e.api.calls.showSnack), [{ msg: 'Hi', type: 'SUCCESS' }]);
    const entries = e.history.list();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].outcome, 'ok');
    assert.equal(entries[0].mode, 'auto');
    assert.equal(entries[0].automationId, 'r_rule0001');
    assert.ok(entries[0].durationMs >= 0);
    assert.equal(e.doc.rules[0].meta.runCount, 1);
    assert.equal(e.doc.rules[0].meta.lastOutcome, 'ok');
    assert.ok(e.changed >= 1);
  });

  t.test('engine: disabled automation is skipped', async () => {
    const e = await env([mkRule({ isEnabled: false })]);
    const runs = await e.engine.ingestHook('taskCreated', { task: task() });
    assert.equal(runs.length, 0);
    assert.equal(e.history.list().length, 0);
  });

  t.test('engine: failing condition skips actions and history', async () => {
    const r = mkRule({ conditions: { combinator: 'all', items: [{ type: 'task.title', params: { match: 'contains', value: 'zzz' }, negate: false }] } });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('taskCreated', { task: task({ title: 'abc' }) });
    assert.equal(runs.length, 0);
    assert.equal(e.api.calls.showSnack.length, 0);
    assert.equal(e.history.list().length, 0);
  });

  t.test('engine: invalid condition records error outcome and count', async () => {
    const r = mkRule({ conditions: { combinator: 'all', items: [{ type: 'nope', params: {} }] } });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('taskCreated', { task: task() });
    assert.equal(runs[0].outcome, 'error');
    const h = e.history.list();
    assert.equal(h[0].outcome, 'error');
    assert.match(h[0].error, /Unknown condition/);
    assert.equal(e.doc.rules[0].meta.errorCount, 1);
  });

  t.test('engine: multiple rules run in document order', async () => {
    const a = mkRule({ id: 'r_first01', name: 'A', actions: [{ type: 'ui.snack', params: { message: 'A' } }] });
    const b = mkRule({ id: 'r_second1', name: 'B', actions: [{ type: 'ui.snack', params: { message: 'B' } }] });
    const e = await env([a, b]);
    await e.engine.ingestHook('taskCreated', { task: task() });
    assert.deepEqual(plain(e.api.calls.showSnack.map((s) => s.msg)), ['A', 'B']);
  });

  t.test('engine: onError continue runs remaining actions and outcome error', async () => {
    const r = mkRule({
      options: { onError: 'continue', maxPerMinute: 20 },
      actions: [
        { type: 'task.moveToProject', params: { projectId: 'missing' } },
        { type: 'ui.snack', params: { message: 'after' } },
      ],
    });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('taskCreated', { task: task() });
    assert.equal(runs[0].outcome, 'error');
    assert.equal(e.api.calls.showSnack.length, 1);
    assert.equal(e.history.list()[0].actions.length, 2);
    assert.equal(e.history.list()[0].actions[0].error, true);
  });

  t.test('engine: onError halt stops at first failing action', async () => {
    const r = mkRule({
      options: { onError: 'halt', maxPerMinute: 20 },
      actions: [
        { type: 'task.moveToProject', params: { projectId: 'missing' } },
        { type: 'ui.snack', params: { message: 'not run' } },
      ],
    });
    const e = await env([r]);
    await e.engine.ingestHook('taskCreated', { task: task() });
    assert.equal(e.api.calls.showSnack.length, 0);
    assert.equal(e.history.list()[0].actions.length, 1);
  });

  t.test('engine: all actions noop yields outcome noop', async () => {
    const r = mkRule({ actions: [{ type: 'task.markDone', params: {} }] });
    const e = await env([r]);
    await e.engine.ingestHook('taskCreated', { task: task({ isDone: true }) });
    assert.equal(e.history.list()[0].outcome, 'noop');
    assert.equal(e.doc.rules[0].meta.lastOutcome, 'noop');
  });

  t.test('engine: template variables resolved in actions', async () => {
    const r = mkRule({ actions: [{ type: 'ui.snack', params: { message: '{{task.title}} @ {{task.project.title}} ({{task.folder.name}})' } }] });
    const e = await env([r]);
    await e.engine.ingestHook('taskCreated', { task: task({ title: 'Write docs' }) });
    assert.equal(e.api.calls.showSnack[0].msg, 'Write docs @ Hub (Lavoro)');
  });

  t.test('engine: manual run requires a task for task triggers', async () => {
    const e = await env([mkRule()]);
    const res = await e.engine.runManual('r_rule0001', { mode: 'run' });
    assert.equal(res.ok, false);
    assert.match(res.error, /requires a task/);
    assert.equal(e.api.calls.showSnack.length, 0);
  });

  t.test('engine: manual run with target task executes actions', async () => {
    const r = mkRule({ trigger: { type: 'task.completed', params: { scope: 'any' } }, actions: [{ type: 'task.markDone', params: {} }] });
    const e = await env([r], { tasks: [task({ id: 't1', isDone: false })] });
    const res = await e.engine.runManual('r_rule0001', { mode: 'run', targetTask: task({ id: 't1', isDone: false }) });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'ok');
    assert.equal(e.api.calls.updateTask.length, 1);
    const h = e.history.list()[0];
    assert.equal(h.mode, 'manual');
    assert.equal(h.outcome, 'ok');
  });

  t.test('engine: manual run unknown automation returns error', async () => {
    const e = await env([mkRule()]);
    const res = await e.engine.runManual('r_missing1', { mode: 'run' });
    assert.equal(res.ok, false);
    assert.match(res.error, /not found/);
  });

  t.test('engine: manual trigger without task (no task actions) works', async () => {
    const r = mkRule({ trigger: { type: 'manual.run', params: {} }, actions: [{ type: 'ui.snack', params: { message: 'run' } }] });
    const e = await env([r]);
    const res = await e.engine.runManual('r_rule0001', { mode: 'run' });
    assert.equal(res.ok, true);
    assert.equal(e.api.calls.showSnack.length, 1);
  });

  t.test('engine: dry run performs no writes and records dry outcome', async () => {
    const r = mkRule({ actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }] });
    const e = await env([r], { tasks: [task()] });
    const res = await e.engine.runManual('r_rule0001', { mode: 'dry', targetTask: task() });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'dry');
    assert.equal(e.api.calls.updateTask.length, 0);
    assert.equal(e.history.list()[0].outcome, 'dry');
    assert.equal(e.history.list()[0].mode, 'dry');
    assert.equal(e.doc.rules[0].meta.runCount, 0);
    assert.equal(e.doc.rules[0].meta.lastOutcome, 'dry');
  });

  t.test('engine: dry run bulk preview counts without writes', async () => {
    const r = mkRule({
      trigger: { type: 'manual.run', params: {} },
      actions: [{ type: 'folder.applyTagToActiveTasks', params: { folderId: 'f_lavoro', includeSubfolders: true, tagIds: ['lavoro'], createIfMissing: true } }],
    });
    const e = await env([r], { tasks: [task({ id: 'a' }), task({ id: 'b', projectId: 'p_patch' })] });
    const res = await e.engine.runManual('r_rule0001', { mode: 'dry' });
    assert.equal(res.outcome, 'dry');
    assert.equal(e.api.calls.updateTask.length, 0);
    assert.match(e.history.list()[0].actions[0].detail, /2 task/);
  });

  t.test('engine: selfEcho suppresses own update events', async () => {
    const rCreated = mkRule({ id: 'r_created1', actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }] });
    const rUpdated = mkRule({ id: 'r_updated1', trigger: { type: 'task.updated', params: { fields: ['any'] } }, actions: [{ type: 'ui.snack', params: { message: 'changed' } }] });
    const e = await env([rCreated, rUpdated], { tasks: [task()] });
    await e.engine.ingestHook('taskCreated', { task: task() });
    const updatedTask = task({ tagIds: ['t_lavoro'] });
    const runs = await e.engine.ingestHook('taskUpdate', { task: updatedTask, changes: { tagIds: ['t_lavoro'] } });
    assert.equal(runs.length, 0);
    assert.equal(e.api.calls.showSnack.length, 0);
    assert.equal(e.history.list().length, 1);
  });

  t.test('engine: genuine update on another field is not suppressed', async () => {
    const rCreated = mkRule({ id: 'r_created1', actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }] });
    const rUpdated = mkRule({ id: 'r_updated1', trigger: { type: 'task.updated', params: { fields: ['title'] } }, actions: [{ type: 'ui.snack', params: { message: 'changed' } }] });
    const e = await env([rCreated, rUpdated], { tasks: [task()] });
    await e.engine.ingestHook('taskCreated', { task: task() });
    const runs = await e.engine.ingestHook('taskUpdate', { task: task({ title: 'Renamed', tagIds: ['t_lavoro'] }), changes: { title: 'Renamed' } });
    assert.equal(runs.length, 1);
    assert.equal(e.api.calls.showSnack.length, 1);
  });

  t.test('engine: per-rule rate limit blocks excess runs', async () => {
    const r = mkRule({ options: { onError: 'continue', maxPerMinute: 1 } });
    const e = await env([r]);
    assert.equal(r.options.maxPerMinute, 1);
    assert.equal(e.doc.rules[0].options.maxPerMinute, 1);
    const first = await e.engine.ingestHook('taskCreated', { task: task({ id: 't1' }) });
    assert.equal(first[0].outcome, 'ok');
    assert.equal(JSON.stringify(e.engine._state().runTimes), JSON.stringify({ r_rule0001: [e.getClock()] }));
    const runs = await e.engine.ingestHook('taskCreated', { task: task({ id: 't2' }) });
    assert.equal(runs[0].outcome, 'error');
    assert.match(runs[0].error, /Rate limit exceeded/);
    const h = e.history.list();
    assert.equal(h.length, 2);
    assert.equal(h[0].outcome, 'error');
  });

  t.test('engine: three rate-limit violations auto-disable automation', async () => {
    const r = mkRule({ options: { onError: 'continue', maxPerMinute: 1 } });
    const e = await env([r]);
    await e.engine.ingestHook('taskCreated', { task: task({ id: 'a' }) });
    await e.engine.ingestHook('taskCreated', { task: task({ id: 'b' }) });
    await e.engine.ingestHook('taskCreated', { task: task({ id: 'c' }) });
    const res4 = await e.engine.ingestHook('taskCreated', { task: task({ id: 'd' }) });
    assert.equal(res4[0].autoDisabled, true);
    assert.equal(e.doc.rules[0].isEnabled, false);
    assert.equal(e.autoDisabled.length, 1);
    assert.equal(e.autoDisabled[0].count, 3);
    assert.ok(e.history.list()[0].autoDisabled);
    assert.equal(e.autoDisabled[0].id, 'r_rule0001');
    assert.equal(e.history.list()[0].mode, 'auto');
    assert.match(e.history.list()[0].error, /Auto-disabled/);
  });

  t.test('engine: global rate limit blocks runs across automations', async () => {
    const rA = mkRule({ id: 'r_glob0001', options: { onError: 'continue', maxPerMinute: 100 }, actions: [{ type: 'ui.snack', params: { message: 'a' } }] });
    const rB = mkRule({ id: 'r_glob0002', options: { onError: 'continue', maxPerMinute: 100 }, actions: [{ type: 'ui.snack', params: { message: 'b' } }] });
    const e2 = await env([rA, rB]);
    for (let i = 0; i < 60; i++) await e2.engine.ingestHook('taskCreated', { task: task({ id: 't' + i }) });
    const res = await e2.engine.ingestHook('taskCreated', { task: task({ id: 't_last' }) });
    assert.equal(res[0].error.includes('Global rate limit exceeded'), true);
  });

  t.test('engine: chain depth above 5 is skipped with visible history error', async () => {
    const e = await env([mkRule()]);
    const res = await e.engine.processEvent({ kind: 'task.created', task: task(), depth: 6 });
    assert.equal(res[0].skipped, 'depth');
    assert.match(e.history.list()[0].error, /depth/i);
  });

  t.test('engine: depth 5 still runs', async () => {
    const e = await env([mkRule()]);
    const res = await e.engine.processEvent({ kind: 'task.created', task: task(), depth: 5 });
    assert.equal(res[0].outcome, 'ok');
  });

  t.test('engine: task deleted without snapshot records no-snapshot outcome', async () => {
    const r = mkRule({ trigger: { type: 'task.deleted', params: {} } });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('taskDelete', { taskId: 'never-seen' });
    assert.equal(runs[0].outcome, 'no-snapshot');
    assert.equal(e.history.list()[0].outcome, 'no-snapshot');
    assert.equal(e.doc.rules[0].meta.lastOutcome, 'no-snapshot');
    assert.equal(e.api.calls.showSnack.length, 0);
  });

  t.test('engine: task deleted uses snapshot for template vars', async () => {
    const r = mkRule({ trigger: { type: 'task.deleted', params: {} }, actions: [{ type: 'ui.snack', params: { message: 'Deleted {{task.title}}' } }] });
    const e = await env([r], { tasks: [task({ id: 'gone', title: 'Old task' })] });
    await e.engine.ingestHook('taskCreated', { task: task({ id: 'gone', title: 'Old task' }) });
    e.doc.rules[0].trigger.type = 'task.deleted'; // no-op, keep rule deleted trigger? re-create below
    const e2 = await env([mkRule({ id: 'r_del00001', trigger: { type: 'task.deleted', params: {} }, actions: [{ type: 'ui.snack', params: { message: 'Deleted {{task.title}}' } }] })], { tasks: [task({ id: 'gone', title: 'Old task' })] });
    await e2.snapshot.load([task({ id: 'gone', title: 'Old task' })]);
    const runs = await e2.engine.ingestHook('taskDelete', { taskId: 'gone' });
    assert.equal(runs[0].outcome, 'ok');
    assert.equal(e2.api.calls.showSnack[0].msg, 'Deleted Old task');
  });

  t.test('engine: derived tagAdded trigger through snapshot diff', async () => {
    const r = mkRule({ trigger: { type: 'task.tagAdded', params: { tagIds: ['t_lavoro'] } }, actions: [{ type: 'ui.snack', params: { message: 'tagged' } }] });
    const e = await env([r], { tasks: [task({ tagIds: [] })] });
    await e.snapshot.load([task({ tagIds: [] })]);
    const runs = await e.engine.ingestHook('taskUpdate', { task: task({ tagIds: ['t_lavoro'] }), changes: { tagIds: ['t_lavoro'] } });
    assert.equal(runs.length, 1);
    assert.equal(e.api.calls.showSnack.length, 1);
  });

  t.test('engine: movedToFolder includes subfolders only when enabled', async () => {
    const inc = mkRule({ id: 'r_inc00001', trigger: { type: 'task.movedToFolder', params: { folderId: 'f_lavoro', includeSubfolders: true } }, actions: [{ type: 'ui.snack', params: { message: 'moved' } }] });
    const exc = mkRule({ id: 'r_exc00001', trigger: { type: 'task.movedToFolder', params: { folderId: 'f_lavoro', includeSubfolders: false } }, actions: [{ type: 'ui.snack', params: { message: 'moved2' } }] });
    const e = await env([inc, exc], { tasks: [task({ projectId: 'p_x' })] });
    await e.snapshot.load([task({ id: 't1', projectId: 'p_x', tagIds: [] })]);
    const runs = await e.engine.ingestHook('taskUpdate', { task: task({ projectId: 'p_patch' }), changes: { projectId: 'p_patch' } });
    assert.equal(runs.length, 1);
    assert.equal(runs[0].ruleId, 'r_inc00001');
  });

  t.test('engine: project.updated double filter routes correctly', async () => {
    const r = mkRule({ trigger: { type: 'project.updated', params: {} }, actions: [{ type: 'ui.snack', params: { message: 'proj' } }] });
    const e = await env([r]);
    const none = await e.engine.ingestHook('projectListUpdate', { action: { type: '[Task Shared] addTask' }, projectId: 'p_hub', changes: { title: 'X' } });
    assert.equal(none.length, 0);
    const runs = await e.engine.ingestHook('projectListUpdate', { action: { type: '[Project] Update Project' }, projectId: 'p_hub', project: { id: 'p_hub', title: 'New' }, changes: { title: 'New' } });
    assert.equal(runs.length, 1);
    assert.equal(e.api.calls.showSnack.length, 1);
  });

  t.test('engine: workcontext.changed trigger and active context condition', async () => {
    const r = mkRule({ trigger: { type: 'workcontext.changed', params: { to: 'PROJECT' } }, conditions: { combinator: 'all', items: [{ type: 'context.active', params: { type: 'PROJECT', id: 'p_hub' }, negate: false }] }, actions: [{ type: 'ui.snack', params: { message: 'ctx' } }] });
    const e = await env([r], { workContext: { id: 'p_hub', type: 'PROJECT' } });
    const runs = await e.engine.ingestHook('workContextChange', { id: 'p_hub', type: 'PROJECT', title: 'Hub' });
    assert.equal(runs.length, 1);
  });

  t.test('engine: day.finished hook runs day trigger', async () => {
    const r = mkRule({ trigger: { type: 'day.finished', params: {} }, actions: [{ type: 'ui.snack', params: { message: 'bye' } }] });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('finishDay', { date: '2026-12-19' });
    assert.equal(runs.length, 1);
    assert.equal(e.api.calls.showSnack[0].msg, 'bye');
  });

  t.test('engine: tracking started/stopped via currentTaskChange', async () => {
    const r = mkRule({ trigger: { type: 'task.trackingStopped', params: {} }, actions: [{ type: 'ui.snack', params: { message: 'stopped' } }] });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('currentTaskChange', { current: task({ id: 'b' }), previous: task({ id: 'a' }) });
    assert.equal(runs.length, 1);
    assert.equal(e.api.calls.showSnack.length, 1);
  });

  t.test('engine: folder.taskCreated matches nested project via folders index', async () => {
    const r = mkRule({ trigger: { type: 'folder.taskCreated', params: { folderId: 'f_lavoro', includeSubfolders: true } }, actions: [{ type: 'ui.snack', params: { message: 'folder' } }] });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('taskCreated', { task: task({ projectId: 'p_patch' }) });
    assert.equal(runs.length, 1);
  });

  t.test('engine: built-in action update uses refreshed task between actions', async () => {
    const r = mkRule({ actions: [
      { type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } },
      { type: 'task.addTags', params: { tagIds: ['urgent'], createIfMissing: true } },
    ] });
    const e = await env([r], { tasks: [task()] });
    await e.engine.ingestHook('taskCreated', { task: task() });
    assert.deepEqual(plain(e.api.tasks[0].tagIds), ['t_lavoro', 't_urgent']);
  });

  t.test('engine: refreshFolders unavailable degrades folder trigger visibly (no crash)', async () => {
    let clock = Date.parse('2026-12-19T12:00:00');
    const api = new FakePluginAPI({ tasks: [task()], idb: { mode: 'corrupt-tree' } });
    const folders = SpA.folders.createManager(createFakeIdb({ mode: 'corrupt-tree' }));
    await folders.refresh(clock);
    const history = SpA.history.create({ storage: makeMemoryStorage(), now: () => clock });
    const doc = { schemaVersion: 2, rules: [mkRule({ trigger: { type: 'folder.taskCreated', params: { folderId: 'f_lavoro', includeSubfolders: true } } })] };
    const engine = SpA.engine.create({ api, folders, snapshot: SpA.snapshot.create(), history, now: () => clock, todayStr: () => '2026-12-19', getRules: () => doc.rules });
    const runs = await engine.ingestHook('taskCreated', { task: task() });
    assert.equal(runs.length, 0);
    assert.equal(folders.status().ok, false);
  });

  t.test('engine: runTimes window resets after 60s', async () => {
    const r = mkRule({ options: { onError: 'continue', maxPerMinute: 1 } });
    const e = await env([r]);
    await e.engine.ingestHook('taskCreated', { task: task({ id: 'a' }) });
    const blocked = await e.engine.ingestHook('taskCreated', { task: task({ id: 'b' }) });
    assert.equal(blocked[0].outcome, 'error');
    e.setClock(e.getClock() + 61000);
    const ok = await e.engine.ingestHook('taskCreated', { task: task({ id: 'c' }) });
    assert.equal(ok[0].outcome, 'ok');
  });

  t.test('engine: task.create action in automation creates tagged task in triggering project', async () => {
    const r = mkRule({ actions: [{ type: 'task.create', params: { title: 'Follow-up for {{task.title}}', tagIds: ['urgent'], parentId: 'none' } }] });
    const e = await env([r], { tasks: [task({ id: 't1', title: 'Main', projectId: 'p_patch' })] });
    await e.engine.ingestHook('taskCreated', { task: task({ id: 't1', title: 'Main', projectId: 'p_patch' }) });
    assert.equal(e.api.calls.addTask.length, 1);
    assert.equal(e.api.calls.addTask[0].data.title, 'Follow-up for Main');
    assert.equal(e.api.calls.addTask[0].data.projectId, 'p_patch');
  });

  t.test('engine: history entries carry partial metadata for bulk actions', async () => {
    const tasks = Array.from({ length: 201 }, (_, i) => task({ id: 'b' + i }));
    const r = mkRule({ trigger: { type: 'manual.run', params: {} }, actions: [{ type: 'folder.applyTagToActiveTasks', params: { folderId: 'f_lavoro', includeSubfolders: false, tagIds: ['lavoro'], createIfMissing: true } }] });
    const e = await env([r], { tasks });
    const res = await e.engine.runManual('r_rule0001', { mode: 'run' });
    assert.equal(res.partial, true);
    assert.equal(res.remaining, 1);
    const h = e.history.list()[0];
    assert.equal(h.partial, true);
    assert.equal(h.remaining, 1);
  });

  t.test('engine: unknown action is reported as error outcome', async () => {
    const r = mkRule({ actions: [{ type: 'nope.action', params: {} }] });
    const e = await env([r]);
    const runs = await e.engine.ingestHook('taskCreated', { task: task() });
    assert.equal(runs[0].outcome, 'error');
    assert.match(e.history.list()[0].error, /Unknown action/);
  });

  t.test('engine: missing task action returns error not crash (continue)', async () => {
    const r = mkRule({ trigger: { type: 'manual.run', params: {} }, actions: [{ type: 'task.markDone', params: {} }, { type: 'ui.snack', params: { message: 'after' } }] });
    const e = await env([r]);
    const res = await e.engine.runManual('r_rule0001', { mode: 'run' });
    assert.equal(res.ok, false); // engine requires task due to task action
    assert.match(res.error, /requires a task/);
  });

  t.test('engine: manual run fires task.created rule with target and conditions all/any', async () => {
    const r = mkRule({ conditions: { combinator: 'any', items: [{ type: 'task.title', params: { match: 'contains', value: 'nope' }, negate: false }, { type: 'task.title', params: { match: 'contains', value: 'yes' }, negate: false }] }, actions: [{ type: 'ui.snack', params: { message: 'matched' } }] });
    const e = await env([r], { tasks: [task({ id: 't1', title: 'yes please' })] });
    const res = await e.engine.runManual('r_rule0001', { mode: 'run', targetTask: task({ id: 't1', title: 'yes please' }) });
    assert.equal(res.ok, true);
    assert.equal(e.api.calls.showSnack.length, 1);
  });

  t.test('engine: pendingDepth is consumed so repeated genuine updates never hit the depth limit', async () => {
    const rCreated = mkRule({ id: 'r_pend0001', actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }] });
    const rUpdated = mkRule({ id: 'r_pend0002', trigger: { type: 'task.updated', params: { fields: ['title'] } }, actions: [{ type: 'ui.snack', params: { message: 'changed' } }] });
    const e = await env([rCreated, rUpdated], { tasks: [task()] });
    await e.engine.ingestHook('taskCreated', { task: task() });
    for (let i = 0; i < 8; i++) {
      const runs = await e.engine.ingestHook('taskUpdate', {
        task: task({ title: 'Renamed ' + i, tagIds: ['l_t'] }),
        changes: { title: 'Renamed ' + i },
      });
      assert.equal(runs.length, 1, 'poll ' + i);
      assert.equal(runs[0].outcome, 'ok', 'poll ' + i);
    }
    const h = e.history.list();
    assert.equal(h.some((x) => /depth/i.test(x.error || '')), false);
  });

  t.test('engine: depth error is attributed to the matching rule, not the first rule', async () => {
    const first = mkRule({ id: 'r_first001', name: 'First', trigger: { type: 'manual.run', params: {} } });
    const second = mkRule({ id: 'r_second01', name: 'Second', trigger: { type: 'task.created', params: { scope: 'any' } } });
    const e = await env([first, second]);
    const res = await e.engine.processEvent({ kind: 'task.created', task: task(), depth: 6 });
    assert.equal(res[0].skipped, 'depth');
    const h = e.history.list()[0];
    assert.equal(h.automationId, 'r_second01');
    assert.equal(h.automationName, 'Second');
  });

  t.test('engine: manual run evaluates conditions and returns nomatch without executing actions', async () => {
    const r = mkRule({
      conditions: { combinator: 'all', items: [{ type: 'task.title', params: { match: 'contains', value: 'yes' }, negate: false }] },
      actions: [{ type: 'ui.snack', params: { message: 'should not run' } }],
    });
    const e = await env([r], { tasks: [task({ id: 't1', title: 'no match' })] });
    const res = await e.engine.runManual('r_rule0001', { mode: 'run', targetTask: task({ id: 't1', title: 'no match' }) });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'nomatch');
    assert.equal(res.skipped, 'conditions');
    assert.match(res.reason, /Conditions did not match/);
    assert.equal(e.api.calls.showSnack.length, 0);
    const h = e.history.list()[0];
    assert.equal(h.outcome, 'nomatch');
    assert.equal(h.mode, 'manual');
    assert.equal(e.doc.rules[0].meta.runCount, 0);
    assert.equal(e.doc.rules[0].meta.lastOutcome, 'nomatch');
  });

  t.test('engine: manual dry run with failing conditions records dry nomatch, no writes', async () => {
    const r = mkRule({
      conditions: { combinator: 'any', items: [{ type: 'task.isDone', params: {}, negate: false }] },
      actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }],
    });
    const e = await env([r], { tasks: [task({ id: 't1', isDone: false })] });
    const res = await e.engine.runManual('r_rule0001', { mode: 'dry', targetTask: task({ id: 't1', isDone: false }) });
    assert.equal(res.ok, true);
    assert.equal(res.outcome, 'nomatch');
    assert.equal(e.api.calls.updateTask.length, 0);
    const h = e.history.list()[0];
    assert.equal(h.mode, 'dry');
    assert.equal(h.outcome, 'nomatch');
  });
};
