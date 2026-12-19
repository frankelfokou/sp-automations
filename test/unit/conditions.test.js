'use strict';

const assert = require('node:assert/strict');
const { loadHost, FakePluginAPI, plain } = require('../harness');

const TREE = [{ k: 'f', id: 'f_root', name: 'Root', children: [{ k: 'p', id: 'p1' }, { k: 'f', id: 'f_sub', name: 'Sub', children: [{ k: 'p', id: 'p2' }] }] }];

const SAMPLE = {
  'task.title': { match: 'contains', value: 'x' },
  'task.notes': { match: 'contains', value: 'x' },
  'task.project': { op: 'is', projectIds: ['p1'] },
  'task.folder': { folderId: 'f_root', includeSubfolders: true },
  'task.tags': { match: 'hasAny', tagIds: ['a'] },
  'task.timeEstimate': { op: 'gte', ms: 60000 },
  'task.timeSpent': { op: 'gt', ms: 0 },
  'task.dueDay': { op: 'today' },
  'task.isDone': {},
  'task.isSubtask': {},
  'task.hasSubtasks': {},
  'task.age': { op: 'olderThan', amount: 1, unit: 'day' },
  'task.updatedAge': { op: 'newerThan', amount: 2, unit: 'hour' },
  'task.isRecurring': {},
  'event.changedFields': { fields: ['title'] },
  'project.isArchived': {},
  'project.title': { match: 'contains', value: 'P' },
  'time.weekday': { weekdays: [5] },
  'time.between': { from: '09:00', to: '17:00' },
  'context.active': { type: 'PROJECT', id: 'p1' },
  'counter.value': { counterId: 'c1', op: 'gte', value: 2 },
};

module.exports = async function (t) {
  const SpA = loadHost();
  const C = SpA.conditions;
  const folders = SpA.folders.fromTree(TREE);
  const NOW = Date.parse('2026-12-19T12:00:00'); // Saturday 2026-12-19
  const baseCtx = (over = {}) => ({
    folders,
    now: NOW,
    todayStr: '2026-12-19',
    api: new FakePluginAPI({ counters: { c1: 3 } }),
    ...over,
  });
  const taskCtx = (task, over = {}) => baseCtx({ task: { id: 't1', title: 'Task', notes: '', projectId: 'p1', tagIds: [], isDone: false, created: NOW - 2 * 86400000, updated: NOW - 60000, ...task }, ...over });
  const one = async (type, params, ctx) => (await C.evaluate({ combinator: 'all', items: [{ type, params, negate: false }] }, ctx)).ok;

  t.test('conditions: registry size >= 20', () => {
    assert.ok(C.list().length >= 21);
  });
  for (const id of Object.keys(SAMPLE)) {
    t.test('conditions: describe for ' + id, () => {
      const e = C.get(id);
      assert.ok(e, 'missing ' + id);
      const s = e.describe(SAMPLE[id], { folderName: () => 'Root', projectTitle: () => 'P1', tagTitle: () => 'A' });
      assert.equal(typeof s, 'string');
      assert.ok(s.length > 0);
    });
  }
  t.test('conditions: evaluate empty group is true', async () => {
    const r = await C.evaluate({ combinator: 'any', items: [] }, baseCtx());
    assert.equal(r.ok, true);
    assert.equal(r.empty, true);
  });
  t.test('conditions: unknown condition returns error', async () => {
    const r = await C.evaluate({ combinator: 'all', items: [{ type: 'nope', params: {} }] }, baseCtx());
    assert.equal(r.ok, false);
    assert.match(r.error, /Unknown condition/);
  });
  t.test('conditions: combinator all vs any', async () => {
    const group = (comb) => ({ combinator: comb, items: [
      { type: 'task.title', params: { match: 'contains', value: 'yes' } },
      { type: 'task.title', params: { match: 'contains', value: 'no' } },
    ] });
    assert.equal((await C.evaluate(group('all'), taskCtx({ title: 'yes' }))).ok, false);
    assert.equal((await C.evaluate(group('any'), taskCtx({ title: 'yes' }))).ok, true);
  });
  t.test('conditions: negation inverts result', async () => {
    const g = (neg) => ({ combinator: 'all', items: [{ type: 'task.title', params: { match: 'contains', value: 'x' }, negate: neg }] });
    assert.equal((await C.evaluate(g(false), taskCtx({ title: 'x' }))).ok, true);
    assert.equal((await C.evaluate(g(true), taskCtx({ title: 'x' }))).ok, false);
    assert.equal((await C.evaluate(g(true), taskCtx({ title: 'y' }))).ok, true);
  });
  t.test('conditions: substring matches are case-insensitive', async () => {
    assert.equal(await one('task.title', { match: 'contains', value: 'ABC' }, taskCtx({ title: 'xxabcxx' })), true);
    assert.equal(await one('task.title', { match: 'startsWith', value: 'abc' }, taskCtx({ title: 'ABC def' })), true);
    assert.equal(await one('task.title', { match: 'endsWith', value: 'def' }, taskCtx({ title: 'ABC DEF' })), true);
    assert.equal(await one('task.title', { match: 'equals', value: 'abc def' }, taskCtx({ title: 'ABC DEF' })), true);
  });
  t.test('conditions: regex match valid and invalid', async () => {
    assert.equal(await one('task.title', { match: 'regex', value: '^fix\\s+\\d+' }, taskCtx({ title: 'fix 42 bug' })), true);
    const r = await C.evaluate({ combinator: 'all', items: [{ type: 'task.title', params: { match: 'regex', value: '(' } }] }, taskCtx({ title: 'x' }));
    assert.equal(r.ok, false);
    assert.match(r.error, /failed/);
  });
  t.test('conditions: regex guard rejects nested quantifiers and long patterns', () => {
    assert.match(C.checkRegex('(a+)+$'), /nested/);
    assert.match(C.checkRegex('a'.repeat(129)), /too long/);
    assert.equal(C.checkRegex('^[a-z0-9]+$'), null);
    assert.match(C.checkRegex('('), /valid regular/);
  });
  t.test('conditions: task.notes contains / regex', async () => {
    assert.equal(await one('task.notes', { match: 'contains', value: 'todo' }, taskCtx({ notes: 'my TODO list' })), true);
    assert.equal(await one('task.notes', { match: 'regex', value: '\\d+' }, taskCtx({ notes: 'abc' })), false);
  });
  t.test('conditions: task.project is/isNot/in', async () => {
    assert.equal(await one('task.project', { op: 'is', projectIds: ['p1'] }, taskCtx({ projectId: 'p1' })), true);
    assert.equal(await one('task.project', { op: 'isNot', projectIds: ['p1'] }, taskCtx({ projectId: 'p1' })), false);
    assert.equal(await one('task.project', { op: 'isNot', projectIds: ['p9'] }, taskCtx({ projectId: 'p1' })), true);
    assert.equal(await one('task.project', { op: 'in', projectIds: ['p9', 'p1'] }, taskCtx({ projectId: 'p1' })), true);
    assert.equal(await one('task.project', { op: 'is', projectIds: ['p1'] }, taskCtx({ projectId: null })), false);
  });
  t.test('conditions: task.folder respects subfolders', async () => {
    assert.equal(await one('task.folder', { folderId: 'f_root', includeSubfolders: true }, taskCtx({ projectId: 'p2' })), true);
    assert.equal(await one('task.folder', { folderId: 'f_root', includeSubfolders: false }, taskCtx({ projectId: 'p2' })), false);
    assert.equal(await one('task.folder', { folderId: 'f_root', includeSubfolders: false }, taskCtx({ projectId: 'p1' })), true);
    assert.equal(await one('task.folder', { folderId: 'f_root', includeSubfolders: true }, taskCtx({ projectId: 'p_out' })), false);
  });
  t.test('conditions: task.tags hasAny/hasAll/hasNone', async () => {
    assert.equal(await one('task.tags', { match: 'hasAny', tagIds: ['a', 'b'] }, taskCtx({ tagIds: ['b'] })), true);
    assert.equal(await one('task.tags', { match: 'hasAll', tagIds: ['a', 'b'] }, taskCtx({ tagIds: ['b'] })), false);
    assert.equal(await one('task.tags', { match: 'hasNone', tagIds: ['a'] }, taskCtx({ tagIds: ['b'] })), true);
    assert.equal(await one('task.tags', { match: 'hasNone', tagIds: [] }, taskCtx({ tagIds: [] })), true);
    assert.equal(await one('task.tags', { match: 'hasAny', tagIds: [] }, taskCtx({ tagIds: ['a'] })), false);
  });
  t.test('conditions: timeEstimate and timeSpent operators incl boundaries', async () => {
    const tctx = taskCtx({ timeEstimate: 60000, timeSpent: 120000 });
    assert.equal(await one('task.timeEstimate', { op: 'eq', ms: 60000 }, tctx), true);
    assert.equal(await one('task.timeEstimate', { op: 'lt', ms: 60000 }, tctx), false);
    assert.equal(await one('task.timeEstimate', { op: 'lte', ms: 60000 }, tctx), true);
    assert.equal(await one('task.timeEstimate', { op: 'gte', ms: 60000 }, tctx), true);
    assert.equal(await one('task.timeEstimate', { op: 'gt', ms: 60000 }, tctx), false);
    assert.equal(await one('task.timeSpent', { op: 'gt', ms: 60000 }, tctx), true);
  });
  t.test('conditions: dueDay today/tomorrow/withinDays/overdue/empty', async () => {
    assert.equal(await one('task.dueDay', { op: 'today' }, taskCtx({ dueDay: '2026-12-19' })), true);
    assert.equal(await one('task.dueDay', { op: 'today' }, taskCtx({ dueDay: '2026-12-20' })), false);
    assert.equal(await one('task.dueDay', { op: 'tomorrow' }, taskCtx({ dueDay: '2026-12-20' })), true);
    assert.equal(await one('task.dueDay', { op: 'withinDays', days: 2 }, taskCtx({ dueDay: '2026-12-21' })), true);
    assert.equal(await one('task.dueDay', { op: 'withinDays', days: 2 }, taskCtx({ dueDay: '2026-12-22' })), false);
    assert.equal(await one('task.dueDay', { op: 'overdue' }, taskCtx({ dueDay: '2026-12-18' })), true);
    assert.equal(await one('task.dueDay', { op: 'overdue' }, taskCtx({ dueDay: '2026-12-19' })), false);
    assert.equal(await one('task.dueDay', { op: 'empty' }, taskCtx({ dueDay: null })), true);
    assert.equal(await one('task.dueDay', { op: 'notEmpty' }, taskCtx({ dueDay: '2026-12-19' })), true);
  });
  t.test('conditions: dueDay before/after fixed dates', async () => {
    assert.equal(await one('task.dueDay', { op: 'before', date: '2026-12-20' }, taskCtx({ dueDay: '2026-12-19' })), true);
    assert.equal(await one('task.dueDay', { op: 'after', date: '2026-12-20' }, taskCtx({ dueDay: '2026-12-19' })), false);
    assert.equal(await one('task.dueDay', { op: 'before', date: '2026-12-20' }, taskCtx({ dueDay: null })), false);
  });
  t.test('conditions: isDone/isSubtask/hasSubtasks/isRecurring', async () => {
    assert.equal(await one('task.isDone', {}, taskCtx({ isDone: true })), true);
    assert.equal(await one('task.isDone', {}, taskCtx({ isDone: false })), false);
    assert.equal(await one('task.isSubtask', {}, taskCtx({ parentId: 'p' })), true);
    assert.equal(await one('task.isSubtask', {}, taskCtx({ parentId: null })), false);
    assert.equal(await one('task.hasSubtasks', {}, taskCtx({ subTaskIds: ['a'] })), true);
    assert.equal(await one('task.isRecurring', {}, taskCtx({ repeatCfgId: 'rc' })), true);
  });
  t.test('conditions: age and updatedAge thresholds', async () => {
    assert.equal(await one('task.age', { op: 'olderThan', amount: 1, unit: 'day' }, taskCtx({ created: NOW - 2 * 86400000 })), true);
    assert.equal(await one('task.age', { op: 'newerThan', amount: 1, unit: 'day' }, taskCtx({ created: NOW - 2 * 86400000 })), false);
    assert.equal(await one('task.updatedAge', { op: 'newerThan', amount: 2, unit: 'hour' }, taskCtx({ updated: NOW - 60000 })), true);
    assert.equal(await one('task.updatedAge', { op: 'olderThan', amount: 2, unit: 'hour' }, taskCtx({ updated: NOW - 60000 })), false);
  });
  t.test('conditions: event.changedFields', async () => {
    const ctx = taskCtx({}, { event: { kind: 'task.updated', changedFields: ['title', 'dueDay'] } });
    assert.equal(await one('event.changedFields', { fields: ['dueDay'] }, ctx), true);
    assert.equal(await one('event.changedFields', { fields: ['notes'] }, ctx), false);
    assert.equal(await one('event.changedFields', { fields: ['any'] }, ctx), true);
  });
  t.test('conditions: project.isArchived and project.title use event project', async () => {
    const ctx = taskCtx({}, { event: { project: { id: 'p1', title: 'My Project', isArchived: true } } });
    assert.equal(await one('project.isArchived', {}, ctx), true);
    assert.equal(await one('project.title', { match: 'contains', value: 'my' }, ctx), true);
    assert.equal(await one('project.title', { match: 'regex', value: '^my\\s' }, ctx), true);
    assert.equal(await one('project.isArchived', {}, taskCtx({})), false);
  });
  t.test('conditions: time.weekday uses now ISO weekday', async () => {
    // 2026-12-19 is a Saturday (6)
    assert.equal(await one('time.weekday', { weekdays: [6] }, baseCtx()), true);
    assert.equal(await one('time.weekday', { weekdays: [5] }, baseCtx()), false);
  });
  t.test('conditions: time.between normal and overnight windows', async () => {
    const ctxAt = (iso) => baseCtx({ now: Date.parse(iso) });
    assert.equal(await one('time.between', { from: '09:00', to: '17:00' }, ctxAt('2026-12-19T12:00:00')), true);
    assert.equal(await one('time.between', { from: '09:00', to: '17:00' }, ctxAt('2026-12-19T17:00:00')), true);
    assert.equal(await one('time.between', { from: '09:00', to: '17:00' }, ctxAt('2026-12-19T18:00:00')), false);
    assert.equal(await one('time.between', { from: '22:00', to: '06:00' }, ctxAt('2026-12-19T23:00:00')), true);
    assert.equal(await one('time.between', { from: '22:00', to: '06:00' }, ctxAt('2026-12-19T05:00:00')), true);
    assert.equal(await one('time.between', { from: '22:00', to: '06:00' }, ctxAt('2026-12-19T12:00:00')), false);
  });
  t.test('conditions: context.active type and id', async () => {
    const ctx = baseCtx({ workContext: { id: 'p1', type: 'PROJECT' } });
    assert.equal(await one('context.active', { type: 'PROJECT', id: 'p1' }, ctx), true);
    assert.equal(await one('context.active', { type: 'TAG' }, ctx), false);
    assert.equal(await one('context.active', { type: 'any' }, ctx), true);
    assert.equal(await one('context.active', { type: 'PROJECT', id: 'p2' }, ctx), false);
  });
  t.test('conditions: counter.value async getCounter', async () => {
    const ctx = baseCtx({ api: new FakePluginAPI({ counters: { c1: 3 } }) });
    assert.equal(await one('counter.value', { counterId: 'c1', op: 'gte', value: 3 }, ctx), true);
    assert.equal(await one('counter.value', { counterId: 'c1', op: 'gt', value: 3 }, ctx), false);
    assert.equal(await one('counter.value', { counterId: 'missing', op: 'eq', value: 0 }, ctx), true);
  });
  t.test('conditions: missing task returns false for task conditions', async () => {
    const ctx = baseCtx();
    assert.equal(await one('task.title', { match: 'contains', value: 'x' }, ctx), false);
    assert.equal(await one('task.isDone', {}, ctx), false);
    assert.equal(await one('task.tags', { match: 'hasNone', tagIds: [] }, ctx), false);
  });
  t.test('conditions: condition exception returns error with type', async () => {
    const ctx = baseCtx({ api: { getCounter: async () => { throw new Error('boom'); } } });
    const r = await C.evaluate({ combinator: 'all', items: [{ type: 'counter.value', params: { counterId: 'c1', op: 'gte', value: 1 } }] }, ctx);
    assert.equal(r.ok, false);
    assert.match(r.error, /Counter|boom/);
  });
  t.test('conditions: task.title regex customValidate in registry', () => {
    const e = C.get('task.title');
    assert.ok(e.customValidate({ match: 'regex', value: '(' }).length > 0);
    assert.equal(e.customValidate({ match: 'contains', value: '(' }).length, 0);
  });
  t.test('conditions: dueDay customValidate requires date for before/after', () => {
    const e = C.get('task.dueDay');
    assert.ok(e.customValidate({ op: 'before' }).length > 0);
    assert.ok(e.customValidate({ op: 'before', date: '2026-02-30' }).length > 0);
    assert.equal(e.customValidate({ op: 'before', date: '2026-02-28' }).length, 0);
  });
};
