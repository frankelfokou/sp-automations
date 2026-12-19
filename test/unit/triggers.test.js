'use strict';

const assert = require('node:assert/strict');
const { loadHost, plain } = require('../harness');

const TREE = [
  {
    k: 'f',
    id: 'f_root',
    name: 'Root',
    children: [
      { k: 'p', id: 'p_direct' },
      { k: 'f', id: 'f_sub', name: 'Sub', children: [{ k: 'p', id: 'p_sub' }] },
    ],
  },
];

const SAMPLE = {
  'task.created': { scope: 'any' },
  'task.completed': { scope: 'any' },
  'task.reopened': {},
  'task.updated': { fields: ['title'] },
  'task.deleted': {},
  'task.tagAdded': { tagIds: [] },
  'task.tagRemoved': { tagIds: [] },
  'task.movedToProject': { projectId: 'p_direct' },
  'task.movedToFolder': { folderId: 'f_root', includeSubfolders: true },
  'task.scheduled': {},
  'task.unscheduled': {},
  'task.trackingStarted': {},
  'task.trackingStopped': {},
  'subtask.created': {},
  'folder.taskCreated': { folderId: 'f_root', includeSubfolders: true },
  'folder.taskUpdated': { folderId: 'f_sub', includeSubfolders: false },
  'project.updated': { projectId: 'p1' },
  'time.daily': { time: '17:00', weekdays: [5] },
  'time.interval': { everyMinutes: 5 },
  'day.changed': {},
  'day.finished': {},
  'workcontext.changed': { to: 'PROJECT', contextId: 'p1' },
  'manual.run': {},
  'shortcut.run': {},
};

function makeCtx(SpA, extra = {}) {
  const folders = SpA.folders.fromTree(TREE);
  return Object.assign({ folders, now: Date.parse('2026-12-19T12:00:00'), todayStr: '2026-12-19' }, extra);
}

const task = (over = {}) => ({
  id: 't1',
  title: 'Task',
  projectId: 'p_root',
  tagIds: [],
  isDone: false,
  parentId: null,
  ...over,
});

module.exports = async function (t) {
  const SpA = loadHost();
  const TR = SpA.triggers;
  const folders = SpA.folders.fromTree(TREE);

  t.test('triggers: MVP registry has 24 entries', () => {
    assert.equal(TR.list().length, 24);
  });
  t.test('triggers: unknown trigger returns null', () => {
    assert.equal(TR.get('task.nope'), null);
  });
  for (const id of Object.keys(SAMPLE)) {
    t.test('triggers: metadata+describe for ' + id, () => {
      const e = TR.get(id);
      assert.ok(e, 'missing ' + id);
      assert.equal(typeof e.name, 'string');
      assert.ok(e.name.length > 0);
      assert.equal(typeof e.group, 'string');
      assert.equal(typeof e.matches, 'function');
      assert.equal(typeof e.describe, 'function');
      const s = e.describe(SAMPLE[id], { folderName: () => 'Root', projectTitle: () => 'P', tagTitle: () => 'T' });
      assert.equal(typeof s, 'string');
      assert.ok(s.length > 0);
    });
  }

  // Routing / normalizer
  t.test('routing: taskCreated -> task.created event', () => {
    const snap = SpA.snapshot.create();
    const evs = SpA.routing.normalizeHook('taskCreated', { task: task({ id: 'a', projectId: 'p_sub' }) }, { snapshot: snap, folders });
    assert.equal(evs.length, 1);
    assert.equal(evs[0].kind, 'task.created');
    assert.ok(snap.get('a'));
  });
  t.test('routing: taskComplete -> task.completed', () => {
    const evs = SpA.routing.normalizeHook('taskComplete', { task: task({ isDone: true }) }, { folders });
    assert.equal(evs[0].kind, 'task.completed');
  });
  t.test('routing: taskUpdate derives changedFields + tags + reopen', () => {
    const snap = SpA.snapshot.create();
    snap.load([task({ id: 'a', title: 'Old', tagIds: ['x'], isDone: true })]);
    const evs = SpA.routing.normalizeHook(
      'taskUpdate',
      { task: task({ id: 'a', title: 'New', tagIds: ['y'], isDone: false }), changes: { title: 'New' } },
      { snapshot: snap, folders },
    );
    assert.equal(evs.length, 1);
    const ev = evs[0];
    assert.equal(ev.kind, 'task.updated');
    assert.ok(ev.changedFields.includes('title'));
    assert.ok(ev.changedFields.includes('isDone'));
    assert.deepEqual(plain(ev.tagsAdded), ['y']);
    assert.deepEqual(plain(ev.tagsRemoved), ['x']);
    assert.equal(ev.reopened, true);
  });
  t.test('routing: taskUpdate without snapshot has no reopen', () => {
    const evs = SpA.routing.normalizeHook('taskUpdate', { task: task({ isDone: false }), changes: { isDone: false } }, { folders });
    assert.equal(evs[0].reopened, false);
    assert.equal(evs[0].hasSnapshot, false);
  });
  t.test('routing: taskDelete uses snapshot then removes it', () => {
    const snap = SpA.snapshot.create();
    snap.load([task({ id: 'gone' })]);
    const evs = SpA.routing.normalizeHook('taskDelete', { taskId: 'gone' }, { snapshot: snap, folders });
    assert.equal(evs[0].kind, 'task.deleted');
    assert.equal(evs[0].hasSnapshot, true);
    assert.equal(evs[0].task.title, 'Task');
    assert.equal(snap.get('gone'), null);
  });
  t.test('routing: taskDelete unknown task marks hasSnapshot false', () => {
    const snap = SpA.snapshot.create();
    const evs = SpA.routing.normalizeHook('taskDelete', { taskId: 'never' }, { snapshot: snap, folders });
    assert.equal(evs[0].hasSnapshot, false);
    assert.equal(evs[0].task, null);
  });
  t.test('routing: currentTaskChange emits stopped and started', () => {
    const evs = SpA.routing.normalizeHook('currentTaskChange', { current: task({ id: 'b' }), previous: task({ id: 'a' }) }, { folders });
    assert.deepEqual(plain(evs.map((e) => e.kind)), ['task.tracking.stopped', 'task.tracking.started']);
  });
  t.test('routing: currentTaskChange stop only', () => {
    const evs = SpA.routing.normalizeHook('currentTaskChange', { current: null, previous: task({ id: 'a' }) }, { folders });
    assert.deepEqual(plain(evs.map((e) => e.kind)), ['task.tracking.stopped']);
  });
  t.test('routing: projectListUpdate double filter rejects wrong action', () => {
    const evs = SpA.routing.normalizeHook('projectListUpdate', { action: { type: '[Task Shared] addTask' }, projectId: 'p1', changes: { title: 'X' } }, { folders });
    assert.equal(evs.length, 0);
  });
  t.test('routing: projectListUpdate double filter rejects task-list noise', () => {
    const evs = SpA.routing.normalizeHook('projectListUpdate', { action: { type: '[Project] Update Project' }, projectId: 'p1', changes: { taskIds: ['a'] } }, { folders });
    assert.equal(evs.length, 0);
  });
  t.test('routing: projectListUpdate accepts project field changes', () => {
    const evs = SpA.routing.normalizeHook('projectListUpdate', { action: { type: '[Project] Update Project' }, projectId: 'p1', project: { id: 'p1', title: 'New' }, changes: { title: 'New', taskIds: [] } }, { folders });
    assert.equal(evs.length, 1);
    assert.equal(evs[0].kind, 'project.updated');
    assert.deepEqual(plain(evs[0].changedFields), ['title']);
  });
  t.test('routing: workContextChange/dayChange/finishDay', () => {
    assert.equal(SpA.routing.normalizeHook('workContextChange', { id: 'p1', type: 'PROJECT', title: 'P' }, { folders })[0].kind, 'workcontext.changed');
    assert.equal(SpA.routing.normalizeHook('dayChange', { todayStr: '2026-12-20' }, { folders })[0].kind, 'day.changed');
    assert.equal(SpA.routing.normalizeHook('finishDay', { date: '2026-12-19' }, { folders })[0].kind, 'day.finished');
  });
  t.test('routing: unknown/unrelated hooks produce no events', () => {
    assert.deepEqual(plain(SpA.routing.normalizeHook('persistedDataChanged', {}, { folders })), []);
    assert.deepEqual(plain(SpA.routing.normalizeHook('action', { action: {} }, { folders })), []);
  });

  // Match behavior
  const ctx = makeCtx(SpA);
  const tsub = task({ id: 's', parentId: 't1', projectId: 'p_sub' });
  const match = (type, params, ev) => TR.matches({ type, params }, ev, ctx);

  t.test('match task.created scope any/root/subtask', () => {
    assert.equal(match('task.created', { scope: 'any' }, { kind: 'task.created', task: task() }), true);
    assert.equal(match('task.created', { scope: 'root' }, { kind: 'task.created', task: task() }), true);
    assert.equal(match('task.created', { scope: 'subtask' }, { kind: 'task.created', task: task() }), false);
    assert.equal(match('task.created', { scope: 'subtask' }, { kind: 'task.created', task: tsub }), true);
    assert.equal(match('task.created', { scope: 'root' }, { kind: 'task.created', task: tsub }), false);
  });
  t.test('match subtask.created only for subtasks', () => {
    assert.equal(match('subtask.created', {}, { kind: 'task.created', task: tsub }), true);
    assert.equal(match('subtask.created', {}, { kind: 'task.created', task: task() }), false);
  });
  t.test('match task.created ignores other kinds', () => {
    assert.equal(match('task.created', { scope: 'any' }, { kind: 'task.completed', task: task() }), false);
  });
  t.test('match task.completed scopes', () => {
    assert.equal(match('task.completed', { scope: 'any' }, { kind: 'task.completed', task: task() }), true);
    assert.equal(match('task.completed', { scope: 'subtask' }, { kind: 'task.completed', task: task() }), false);
  });
  t.test('match task.reopened', () => {
    assert.equal(match('task.reopened', {}, { kind: 'task.updated', reopened: true, task: task() }), true);
    assert.equal(match('task.reopened', {}, { kind: 'task.updated', reopened: false, task: task() }), false);
  });
  t.test('match task.updated any vs specific fields', () => {
    const ev = { kind: 'task.updated', changedFields: ['title'], task: task() };
    assert.equal(match('task.updated', { fields: ['any'] }, ev), true);
    assert.equal(match('task.updated', { fields: ['title'] }, ev), true);
    assert.equal(match('task.updated', { fields: ['dueDay'] }, ev), false);
    assert.equal(match('task.updated', { fields: ['dueDay', 'title'] }, ev), true);
  });
  t.test('match task.deleted', () => {
    assert.equal(match('task.deleted', {}, { kind: 'task.deleted', hasSnapshot: false }), true);
  });
  t.test('match task.tagAdded filter', () => {
    assert.equal(match('task.tagAdded', { tagIds: [] }, { kind: 'task.updated', tagsAdded: ['a'], task: task() }), true);
    assert.equal(match('task.tagAdded', { tagIds: ['a'] }, { kind: 'task.updated', tagsAdded: ['a', 'b'], task: task() }), true);
    assert.equal(match('task.tagAdded', { tagIds: ['c'] }, { kind: 'task.updated', tagsAdded: ['a'], task: task() }), false);
    assert.equal(match('task.tagAdded', { tagIds: [] }, { kind: 'task.updated', tagsAdded: [], task: task() }), false);
  });
  t.test('match task.tagRemoved filter', () => {
    assert.equal(match('task.tagRemoved', { tagIds: ['x'] }, { kind: 'task.updated', tagsRemoved: ['x'], task: task() }), true);
    assert.equal(match('task.tagRemoved', { tagIds: ['y'] }, { kind: 'task.updated', tagsRemoved: ['x'], task: task() }), false);
  });
  t.test('match task.movedToProject', () => {
    const ev = { kind: 'task.updated', changedFields: ['projectId'], task: task({ projectId: 'p_sub' }) };
    assert.equal(match('task.movedToProject', {}, ev), true);
    assert.equal(match('task.movedToProject', { projectId: 'p_sub' }, ev), true);
    assert.equal(match('task.movedToProject', { projectId: 'p_direct' }, ev), false);
    assert.equal(match('task.movedToProject', {}, { kind: 'task.updated', changedFields: ['title'], task: task() }), false);
  });
  t.test('match task.movedToFolder with subfolders', () => {
    const ev = { kind: 'task.updated', changedFields: ['projectId'], task: task({ projectId: 'p_sub' }), previous: { projectId: 'p_x' } };
    assert.equal(match('task.movedToFolder', { folderId: 'f_root', includeSubfolders: true }, ev), true);
    assert.equal(match('task.movedToFolder', { folderId: 'f_root', includeSubfolders: false }, ev), false);
    assert.equal(match('task.movedToFolder', { folderId: 'f_sub', includeSubfolders: false }, ev), true);
  });
  t.test('match task.movedToFolder ignores moves inside same folder', () => {
    const ev = { kind: 'task.updated', changedFields: ['projectId'], task: task({ projectId: 'p_sub' }), previous: { projectId: 'p_direct' } };
    assert.equal(match('task.movedToFolder', { folderId: 'f_root', includeSubfolders: true }, ev), false);
  });
  t.test('match task.movedToFolder without previous fails', () => {
    const ev = { kind: 'task.updated', changedFields: ['projectId'], task: task({ projectId: 'p_sub' }), previous: null };
    assert.equal(match('task.movedToFolder', { folderId: 'f_root', includeSubfolders: true }, ev), true);
  });
  t.test('match task.scheduled and unscheduled', () => {
    assert.equal(match('task.scheduled', {}, { kind: 'task.updated', changedFields: ['dueDay'], task: task({ dueDay: '2026-12-20' }) }), true);
    assert.equal(match('task.scheduled', {}, { kind: 'task.updated', changedFields: ['dueDay'], task: task({ dueDay: null }) }), false);
    assert.equal(match('task.unscheduled', {}, { kind: 'task.updated', changedFields: ['dueDay'], task: task({ dueDay: null }) }), true);
    assert.equal(match('task.unscheduled', {}, { kind: 'task.updated', changedFields: ['dueDay'], task: task({ dueDay: '2026-12-20' }) }), false);
  });
  t.test('match tracking triggers', () => {
    assert.equal(match('task.trackingStarted', {}, { kind: 'task.tracking.started', task: task() }), true);
    assert.equal(match('task.trackingStopped', {}, { kind: 'task.tracking.started', task: task() }), false);
    assert.equal(match('task.trackingStopped', {}, { kind: 'task.tracking.stopped', task: task() }), true);
  });
  t.test('match folder.taskCreated with/without subfolders', () => {
    const ev = { kind: 'task.created', task: task({ projectId: 'p_sub' }) };
    assert.equal(match('folder.taskCreated', { folderId: 'f_root', includeSubfolders: true }, ev), true);
    assert.equal(match('folder.taskCreated', { folderId: 'f_root', includeSubfolders: false }, ev), false);
    assert.equal(match('folder.taskCreated', { folderId: 'f_sub', includeSubfolders: false }, ev), true);
  });
  t.test('match folder.taskUpdated requires changedFields', () => {
    const ev = { kind: 'task.updated', changedFields: ['title'], task: task({ projectId: 'p_sub' }) };
    assert.equal(match('folder.taskUpdated', { folderId: 'f_root', includeSubfolders: true }, ev), true);
    assert.equal(match('folder.taskUpdated', { folderId: 'f_root', includeSubfolders: true }, { ...ev, changedFields: [] }), false);
  });
  t.test('match project.updated filter', () => {
    const ev = { kind: 'project.updated', projectId: 'p1', project: { id: 'p1' } };
    assert.equal(match('project.updated', {}, ev), true);
    assert.equal(match('project.updated', { projectId: 'p1' }, ev), true);
    assert.equal(match('project.updated', { projectId: 'p2' }, ev), false);
  });
  t.test('match time.daily time and weekday', () => {
    assert.equal(match('time.daily', { time: '17:00', weekdays: [5] }, { kind: 'time.daily', time: '17:00', weekday: 5 }), true);
    assert.equal(match('time.daily', { time: '17:00', weekdays: [5] }, { kind: 'time.daily', time: '17:00', weekday: 4 }), false);
    assert.equal(match('time.daily', { time: '18:00', weekdays: [5] }, { kind: 'time.daily', time: '17:00', weekday: 5 }), false);
  });
  t.test('match time.interval', () => {
    assert.equal(match('time.interval', { everyMinutes: 15 }, { kind: 'time.interval', everyMinutes: 15 }), true);
    assert.equal(match('time.interval', { everyMinutes: 15 }, { kind: 'time.interval', everyMinutes: 10 }), false);
  });
  t.test('match day and context triggers', () => {
    assert.equal(match('day.changed', {}, { kind: 'day.changed' }), true);
    assert.equal(match('day.finished', {}, { kind: 'day.finished' }), true);
    assert.equal(match('workcontext.changed', { to: 'any' }, { kind: 'workcontext.changed', context: { type: 'TAG', id: 't1' } }), true);
    assert.equal(match('workcontext.changed', { to: 'PROJECT' }, { kind: 'workcontext.changed', context: { type: 'TAG', id: 't1' } }), false);
    assert.equal(match('workcontext.changed', { to: 'PROJECT', contextId: 'p1' }, { kind: 'workcontext.changed', context: { type: 'PROJECT', id: 'p1' } }), true);
    assert.equal(match('workcontext.changed', { to: 'PROJECT', contextId: 'p2' }, { kind: 'workcontext.changed', context: { type: 'PROJECT', id: 'p1' } }), false);
  });
  t.test('match manual and shortcut triggers', () => {
    assert.equal(match('manual.run', {}, { kind: 'manual.run' }), true);
    assert.equal(match('shortcut.run', {}, { kind: 'shortcut.run' }), true);
    assert.equal(match('shortcut.run', {}, { kind: 'manual.run' }), false);
  });
  t.test('match unknown trigger safely false', () => {
    assert.equal(match('nope', {}, { kind: 'task.created', task: task() }), false);
  });
  t.test('describe accepts missing lookups (falls back to ids)', () => {
    const s = TR.get('folder.taskCreated').describe({ folderId: 'f_root', includeSubfolders: true }, {});
    assert.ok(s.includes('f_root'));
    assert.ok(s.includes('including subfolders'));
  });
  t.test('describe task.updated fields label', () => {
    const s = TR.get('task.updated').describe({ fields: ['title', 'dueDay'] });
    assert.ok(s.includes('title'));
    assert.ok(s.includes('due date'));
  });
  t.test('describe time.daily all days = every day', () => {
    const s = TR.get('time.daily').describe({ time: '09:30', weekdays: [1, 2, 3, 4, 5, 6, 7] });
    assert.match(s, /every day/);
  });
  t.test('describe workcontext changed variants', () => {
    assert.match(TR.get('workcontext.changed').describe({ to: 'TODAY' }), /Today/);
    assert.match(TR.get('workcontext.changed').describe({ to: 'PROJECT', contextId: 'p1' }, { projectTitle: () => 'Alpha' }), /Alpha/);
    assert.match(TR.get('workcontext.changed').describe({ to: 'any' }), /changes/);
  });
};
