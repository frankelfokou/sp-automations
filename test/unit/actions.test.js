'use strict';

const assert = require('node:assert/strict');
const { loadHost, FakePluginAPI, plain } = require('../harness');

const TREE = [
  {
    k: 'f',
    id: 'f_lavoro',
    name: 'Lavoro',
    children: [
      { k: 'p', id: 'p_hub' },
      { k: 'f', id: 'f_sub', name: 'Sub', children: [{ k: 'p', id: 'p_patch' }] },
    ],
  },
  { k: 'f', id: 'f_empty', name: 'Empty', children: [] },
];

const SAMPLE = {
  'task.addTags': { tagIds: ['lavoro'], createIfMissing: true },
  'task.removeTags': { tagIds: ['lavoro'] },
  'task.setTags': { tagIds: ['lavoro'], createIfMissing: false },
  'task.moveToProject': { projectId: 'p_hub' },
  'task.moveToFolder': { folderId: 'f_lavoro' },
  'task.setTitle': { title: '{{task.title}}!' },
  'task.setNotes': { mode: 'append', text: 'note' },
  'task.setDueDay': { mode: 'tomorrow' },
  'task.setTimeEstimate': { mode: 'set', minutes: 30 },
  'task.markDone': {},
  'task.reopen': {},
  'task.delete': {},
  'task.create': { title: 'New', parentId: 'none' },
  'task.startTracking': {},
  'task.stopTracking': {},
  'task.select': {},
  'folder.applyTagToActiveTasks': { folderId: 'f_lavoro', includeSubfolders: true, tagIds: ['lavoro'], createIfMissing: true },
  'folder.moveTasksToProject': { folderId: 'f_lavoro', includeSubfolders: true, projectId: 'p_hub' },
  'tag.rename': { tag: 'lavoro', newTitle: 'work' },
  'project.create': { title: 'New project' },
  'project.open': { projectId: 'p_hub' },
  'project.archive': { projectId: 'p_hub' },
  'counter.increment': { counterId: 'c1', by: 1 },
  'counter.decrement': { counterId: 'c1', by: 1 },
  'counter.set': { counterId: 'c1', value: 3 },
  'ui.snack': { message: 'Hi {{task.title}}', snackType: 'SUCCESS' },
  'ui.notify': { title: 'T', body: 'B' },
  'ui.dialog': { title: 'T', message: 'M' },
  'ui.openProject': { projectId: 'p_hub' },
  'focus.overlay': { visible: true },
  'context.setActive': { type: 'TODAY' },
};

module.exports = async function (t) {
  const SpA = loadHost();
  const A = SpA.actions;
  const folders = SpA.folders.fromTree(TREE);
  const NOW = Date.parse('2026-12-19T12:00:00');

  function makeCtx(opts = {}) {
    const api = opts.api || new FakePluginAPI({
      tasks: opts.tasks || [],
      projects: opts.projects || [{ id: 'p_hub', title: 'Hub', isArchived: false }, { id: 'p_other', title: 'Other', isArchived: false }],
      tags: opts.tags || [{ id: 't_lavoro', title: 'lavoro' }],
      counters: opts.counters || {},
      now: NOW,
    });
    const hasTask = Object.prototype.hasOwnProperty.call(opts, 'task');
    let task;
    if (hasTask) task = opts.task;
    else if (opts.tasks) task = null;
    else task = { id: 't1', title: 'Task', notes: 'n', projectId: 'p_hub', tagIds: [], isDone: false, dueDay: null, timeEstimate: 0 };
    if (!opts.tasks && task && !api.tasks.some((x) => x.id === task.id)) api.tasks.push(plain(task));
    return {
      api,
      folders: opts.folders === undefined ? folders : opts.folders,
      task,
      event: { kind: 'manual.run', task },
      vars: opts.vars || { task, rule: { name: 'Rule' }, today: '2026-12-19', now: '2026-12-19 12:00', time: '12:00', trigger: { type: 'manual.run' } },
      todayStr: '2026-12-19',
      now: NOW,
      lookups: opts.lookups || {},
    };
  }
  const exec = (type, params, ctx, opts) => {
    const e = A.get(type);
    assert.ok(e, 'missing action ' + type);
    return A.execute({ type, params }, ctx, opts);
  };

  for (const id of Object.keys(SAMPLE)) {
    t.test('actions: describe for ' + id, () => {
      const e = A.get(id);
      assert.ok(e, 'missing ' + id);
      assert.equal(typeof e.name, 'string');
      assert.ok(e.name.length > 0);
      assert.equal(typeof e.describe, 'function');
      const s = A.describe({ type: id, params: SAMPLE[id] }, { folderName: () => 'Lavoro', projectTitle: () => 'Hub', tagTitle: () => 'lavoro' });
      assert.equal(typeof s, 'string');
      assert.ok(s.length > 0);
    });
  }

  t.test('actions: unknown action throws', async () => {
    await assert.rejects(() => A.execute({ type: 'nope', params: {} }, makeCtx()), /Unknown action/);
  });
  t.test('actions: taskRequired without task returns error outcome', async () => {
    const res = await exec('task.markDone', {}, makeCtx({ task: null }));
    assert.equal(res.outcome, 'error');
    assert.match(res.detail, /No task/);
  });

  t.test('actions: addTags adds missing tags and preserves existing', async () => {
    const ctx = makeCtx({ task: { id: 't1', title: 'T', projectId: 'p_hub', tagIds: ['x'] } });
    const res = await exec('task.addTags', { tagIds: ['lavoro'], createIfMissing: true }, ctx);
    assert.equal(res.outcome, 'ok');
    assert.deepEqual(plain(ctx.api.calls.updateTask[0].updates.tagIds), ['x', 't_lavoro']);
  });
  t.test('actions: addTags creates missing tag when createIfMissing', async () => {
    const ctx = makeCtx();
    const res = await exec('task.addTags', { tagIds: ['brand-new'], createIfMissing: true }, ctx);
    assert.equal(res.outcome, 'ok');
    assert.equal(ctx.api.calls.addTag.length, 1);
    assert.equal(ctx.api.tags.some((x) => x.title === 'brand-new'), true);
  });
  t.test('actions: addTags createIfMissing false fails visibly on unknown tag', async () => {
    const ctx = makeCtx();
    await assert.rejects(() => exec('task.addTags', { tagIds: ['ghost'], createIfMissing: false }, ctx), /Tag not found/);
  });
  t.test('actions: addTags is a noop when tags already present', async () => {
    const ctx = makeCtx({ task: { id: 't1', projectId: 'p_hub', tagIds: ['t_lavoro'] } });
    const res = await exec('task.addTags', { tagIds: ['lavoro'], createIfMissing: true }, ctx);
    assert.equal(res.outcome, 'noop');
    assert.equal(ctx.api.calls.updateTask.length, 0);
  });
  t.test('actions: removeTags removes and noop when absent', async () => {
    const ctx = makeCtx({ task: { id: 't1', projectId: 'p_hub', tagIds: ['t_lavoro', 'x'] } });
    const r1 = await exec('task.removeTags', { tagIds: ['lavoro'] }, ctx);
    assert.equal(r1.outcome, 'ok');
    assert.deepEqual(plain(ctx.api.tasks[0].tagIds), ['x']);
    const r2 = await exec('task.removeTags', { tagIds: ['lavoro'] }, ctx);
    assert.equal(r2.outcome, 'noop');
  });
  t.test('actions: setTags replaces and noop when unchanged', async () => {
    const ctx = makeCtx({ task: { id: 't1', projectId: 'p_hub', tagIds: ['a'] } });
    const r1 = await exec('task.setTags', { tagIds: ['lavoro'], createIfMissing: false }, ctx);
    assert.equal(r1.outcome, 'ok');
    assert.deepEqual(plain(ctx.api.tasks[0].tagIds), ['t_lavoro']);
    const r2 = await exec('task.setTags', { tagIds: ['lavoro'], createIfMissing: false }, ctx);
    assert.equal(r2.outcome, 'noop');
  });
  t.test('actions: moveToProject moves and noops in same project', async () => {
    const ctx = makeCtx({ task: { id: 't1', projectId: 'p_hub', tagIds: [] } });
    const r0 = await exec('task.moveToProject', { projectId: 'p_hub' }, ctx);
    assert.equal(r0.outcome, 'noop');
    const r1 = await exec('task.moveToProject', { projectId: 'Other' }, ctx);
    assert.equal(r1.outcome, 'ok');
    assert.equal(ctx.api.tasks[0].projectId, 'p_other');
  });
  t.test('actions: moveToProject unknown project error', async () => {
    const ctx = makeCtx();
    await assert.rejects(() => exec('task.moveToProject', { projectId: 'nope' }, ctx), /Project not found/);
  });
  t.test('actions: moveToFolder resolves first direct project and explicit target', async () => {
    const ctx = makeCtx({ task: { id: 't1', projectId: 'p_other', tagIds: [] } });
    const r1 = await exec('task.moveToFolder', { folderId: 'f_lavoro' }, ctx);
    assert.equal(r1.outcome, 'ok');
    assert.equal(ctx.api.tasks[0].projectId, 'p_hub');
    const ctx2 = makeCtx({ task: { id: 't2', projectId: 'p_other', tagIds: [] } });
    const r2 = await exec('task.moveToFolder', { folderId: 'f_lavoro', projectId: 'p_patch' }, ctx2);
    assert.equal(r2.outcome, 'ok');
    assert.equal(ctx2.api.tasks[0].projectId, 'p_patch');
  });
  t.test('actions: moveToFolder errors on unknown/empty folder and foreign project', async () => {
    const ctx = makeCtx();
    await assert.rejects(() => exec('task.moveToFolder', { folderId: 'f_nope' }, ctx), /Folder not found/);
    await assert.rejects(() => exec('task.moveToFolder', { folderId: 'f_empty' }, ctx), /Folder has no projects/);
    await assert.rejects(() => exec('task.moveToFolder', { folderId: 'f_lavoro', projectId: 'p_other' }, ctx), /not in folder/);
    await assert.rejects(() => exec('task.moveToFolder', { folderId: 'f_lavoro' }, makeCtx({ folders: null })), /Folder data is not available/);
  });
  t.test('actions: setTitle renders template, noops and rejects empty', async () => {
    const ctx = makeCtx();
    const r1 = await exec('task.setTitle', { title: '{{task.title}}!' }, ctx);
    assert.equal(r1.outcome, 'ok');
    assert.equal(ctx.api.tasks[0].title, 'Task!');
    assert.equal(ctx.api.calls.updateTask[0].options.isIgnoreShortSyntax, true);
    const r2 = await exec('task.setTitle', { title: 'Task!' }, ctx);
    assert.equal(r2.outcome, 'noop');
    await assert.rejects(() => exec('task.setTitle', { title: '   ' }, ctx), /rendered empty/);
  });
  t.test('actions: setNotes set/append/prepend and noop', async () => {
    const ctx = makeCtx();
    const r1 = await exec('task.setNotes', { mode: 'append', text: 'more' }, ctx);
    assert.equal(r1.outcome, 'ok');
    assert.equal(ctx.api.tasks[0].notes, 'n\nmore');
    await exec('task.setNotes', { mode: 'prepend', text: 'top' }, ctx);
    assert.equal(ctx.api.tasks[0].notes, 'top\nn\nmore');
    await exec('task.setNotes', { mode: 'set', text: 'only' }, ctx);
    assert.equal(ctx.api.tasks[0].notes, 'only');
    const r2 = await exec('task.setNotes', { mode: 'set', text: 'only' }, ctx);
    assert.equal(r2.outcome, 'noop');
  });
  t.test('actions: setDueDay today/tomorrow/inDays/date/clear', async () => {
    const ctx = makeCtx({ task: { id: 't1', projectId: 'p_hub', tagIds: [], dueDay: null } });
    assert.equal((await exec('task.setDueDay', { mode: 'today' }, ctx)).outcome, 'ok');
    assert.equal(ctx.api.tasks[0].dueDay, '2026-12-19');
    await exec('task.setDueDay', { mode: 'tomorrow' }, ctx);
    assert.equal(ctx.api.tasks[0].dueDay, '2026-12-20');
    await exec('task.setDueDay', { mode: 'inDays', days: 3 }, ctx);
    assert.equal(ctx.api.tasks[0].dueDay, '2026-12-22');
    await exec('task.setDueDay', { mode: 'date', date: '2027-01-05' }, ctx);
    assert.equal(ctx.api.tasks[0].dueDay, '2027-01-05');
    const rNoop = await exec('task.setDueDay', { mode: 'date', date: '2027-01-05' }, ctx);
    assert.equal(rNoop.outcome, 'noop');
    await exec('task.setDueDay', { mode: 'clear' }, ctx);
    assert.equal(ctx.api.tasks[0].dueDay, null);
  });
  t.test('actions: setTimeEstimate set/add and noop', async () => {
    const ctx = makeCtx();
    assert.equal((await exec('task.setTimeEstimate', { mode: 'set', minutes: 30 }, ctx)).outcome, 'ok');
    assert.equal(ctx.api.tasks[0].timeEstimate, 1800000);
    await exec('task.setTimeEstimate', { mode: 'add', minutes: 15 }, ctx);
    assert.equal(ctx.api.tasks[0].timeEstimate, 2700000);
    assert.equal((await exec('task.setTimeEstimate', { mode: 'set', minutes: 45 }, ctx)).outcome, 'noop');
  });
  t.test('actions: markDone and reopen with noop detection', async () => {
    const ctx = makeCtx();
    assert.equal((await exec('task.markDone', {}, ctx)).outcome, 'ok');
    assert.equal(ctx.api.tasks[0].isDone, true);
    assert.equal((await exec('task.markDone', {}, ctx)).outcome, 'noop');
    assert.equal((await exec('task.reopen', {}, ctx)).outcome, 'ok');
    assert.equal(ctx.api.tasks[0].isDone, false);
    assert.equal((await exec('task.reopen', {}, ctx)).outcome, 'noop');
  });
  t.test('actions: delete calls deleteTask', async () => {
    const ctx = makeCtx();
    const res = await exec('task.delete', {}, ctx);
    assert.equal(res.outcome, 'ok');
    assert.deepEqual(plain(ctx.api.calls.deleteTask), ['t1']);
  });
  t.test('actions: create renders title/notes, resolves project/tags and parent', async () => {
    const ctx = makeCtx({ task: { id: 'parent1', title: 'Parent', projectId: 'p_hub', tagIds: [] }, vars: { task: { id: 'parent1', title: 'Parent', projectId: 'p_hub' }, today: '2026-12-19' } });
    const res = await exec('task.create', { title: 'Sub {{task.title}}', projectId: 'Hub', tagIds: ['lavoro'], notes: 'n {{today}}', dueDay: '2026-12-25', parentId: 'triggering' }, ctx);
    assert.equal(res.outcome, 'ok');
    const created = ctx.api.tasks.find((x) => x.id === res.createdTaskId);
    assert.equal(created.title, 'Sub Parent');
    assert.equal(created.notes, 'n 2026-12-19');
    assert.equal(created.projectId, 'p_hub');
    assert.equal(created.parentId, 'parent1');
    assert.deepEqual(plain(created.tagIds), ['t_lavoro']);
    assert.equal(created.dueDay, '2026-12-25');
  });
  t.test('actions: create with triggering parent but no task errors', async () => {
    const ctx = makeCtx({ task: null, vars: {} });
    await assert.rejects(() => exec('task.create', { title: 'X', parentId: 'triggering' }, ctx), /Triggering task is required/);
  });
  t.test('actions: startTracking/stopTracking/select call bridge', async () => {
    const ctx = makeCtx();
    await exec('task.startTracking', {}, ctx);
    await exec('task.stopTracking', {}, ctx);
    await exec('task.select', {}, ctx);
    assert.deepEqual(plain(ctx.api.calls.startTracking), ['t1']);
    assert.equal(ctx.api.calls.stopTracking.length, 1);
    assert.deepEqual(plain(ctx.api.calls.selectTask), ['t1']);
  });
  t.test('actions: tag.rename works, noops and errors', async () => {
    const ctx = makeCtx();
    assert.equal((await exec('tag.rename', { tag: 'lavoro', newTitle: 'work' }, ctx)).outcome, 'ok');
    assert.equal(ctx.api.tags[0].title, 'work');
    assert.equal((await exec('tag.rename', { tag: 't_lavoro', newTitle: 'work' }, ctx)).outcome, 'noop');
    await assert.rejects(() => exec('tag.rename', { tag: 'ghost', newTitle: 'x' }, ctx), /Tag not found/);
  });
  t.test('actions: project.create/open/archive', async () => {
    const ctx = makeCtx();
    const r1 = await exec('project.create', { title: 'Zen' }, ctx);
    assert.equal(r1.outcome, 'ok');
    assert.ok(ctx.api.projects.some((p) => p.title === 'Zen'));
    assert.equal((await exec('project.open', { projectId: 'p_hub' }, ctx)).outcome, 'ok');
    assert.deepEqual(plain(ctx.api.calls.openProject), ['p_hub']);
    assert.equal((await exec('project.archive', { projectId: 'p_hub' }, ctx)).outcome, 'ok');
    assert.equal(ctx.api.projects.find((p) => p.id === 'p_hub').isArchived, true);
    assert.equal((await exec('project.archive', { projectId: 'p_hub' }, ctx)).outcome, 'noop');
  });
  t.test('actions: counter.increment creates/updates and passes by', async () => {
    const ctx = makeCtx({ counters: {} });
    const r = await exec('counter.increment', { counterId: 'c1', by: 2 }, ctx);
    assert.equal(r.outcome, 'ok');
    assert.equal(ctx.api.counters.c1, 2);
    assert.deepEqual(plain(ctx.api.calls.incrementCounter), [{ id: 'c1', by: 2 }]);
  });
  t.test('actions: counter.decrement floors and noops at zero', async () => {
    const ctx0 = makeCtx({ counters: {} });
    assert.equal((await exec('counter.decrement', { counterId: 'c0' }, ctx0)).outcome, 'noop');
    const ctx = makeCtx({ counters: { c1: 2 } });
    assert.equal((await exec('counter.decrement', { counterId: 'c1', by: 1 }, ctx)).outcome, 'ok');
    assert.equal(ctx.api.counters.c1, 1);
  });
  t.test('actions: counter.set noops equal and writes different', async () => {
    const ctx = makeCtx({ counters: { c1: 3 } });
    assert.equal((await exec('counter.set', { counterId: 'c1', value: 3 }, ctx)).outcome, 'noop');
    assert.equal((await exec('counter.set', { counterId: 'c1', value: 7 }, ctx)).outcome, 'ok');
    assert.equal(ctx.api.counters.c1, 7);
  });
  t.test('actions: ui.snack renders template', async () => {
    const ctx = makeCtx();
    await exec('ui.snack', { message: 'Done {{task.title}}', snackType: 'INFO' }, ctx);
    assert.deepEqual(plain(ctx.api.calls.showSnack), [{ msg: 'Done Task', type: 'INFO' }]);
  });
  t.test('actions: ui.notify renders title/body', async () => {
    const ctx = makeCtx();
    await exec('ui.notify', { title: 'Hi {{task.title}}', body: 'B' }, ctx);
    assert.equal(ctx.api.calls.notify[0].title, 'Hi Task');
  });
  t.test('actions: ui.dialog escapes html content', async () => {
    const ctx = makeCtx({ task: { id: 't1', title: '<b>x</b>', projectId: 'p_hub', tagIds: [] } });
    await exec('ui.dialog', { title: 'Alert', message: 'Hi {{task.title}}' }, ctx);
    assert.equal(ctx.api.calls.openDialog[0].htmlContent, '<p>Hi &lt;b&gt;x&lt;/b&gt;</p>');
  });
  t.test('actions: ui.openProject and context/focus dispatch actions', async () => {
    const ctx = makeCtx();
    await exec('ui.openProject', { projectId: 'p_hub' }, ctx);
    assert.deepEqual(plain(ctx.api.calls.openProject), ['p_hub']);
    await exec('focus.overlay', { visible: true }, ctx);
    await exec('focus.overlay', { visible: false }, ctx);
    assert.deepEqual(plain(ctx.api.calls.dispatchAction), [
      { type: '[FocusMode] Show Overlay' },
      { type: '[FocusMode] Hide Overlay' },
    ]);
    await exec('context.setActive', { type: 'TODAY' }, ctx);
    await exec('context.setActive', { type: 'PROJECT', id: 'p_hub' }, ctx);
    const d = plain(ctx.api.calls.dispatchAction);
    assert.equal(d[2].type, '[WorkContext] Set Active Work Context');
    assert.deepEqual({ activeId: d[2].activeId, activeType: d[2].activeType }, { activeId: 'TODAY', activeType: 'TAG' });
    assert.deepEqual({ activeId: d[3].activeId, activeType: d[3].activeType }, { activeId: 'p_hub', activeType: 'PROJECT' });
  });
  t.test('actions: bulk applyTagToActiveTasks tags folder tasks incl subfolders', async () => {
    const tasks = [
      { id: 'a', projectId: 'p_hub', tagIds: [] },
      { id: 'b', projectId: 'p_patch', tagIds: [] },
      { id: 'c', projectId: 'p_other', tagIds: [] },
    ];
    const ctx = makeCtx({ tasks });
    const r = await exec('folder.applyTagToActiveTasks', { folderId: 'f_lavoro', includeSubfolders: true, tagIds: ['lavoro'], createIfMissing: true }, ctx);
    assert.equal(r.outcome, 'ok');
    assert.equal(r.partial, false);
    const ids = ctx.api.calls.updateTask.map((c) => c.id).sort();
    assert.deepEqual(ids, ['a', 'b']);
    assert.deepEqual(plain(ctx.api.tasks.find((x) => x.id === 'a').tagIds), ['t_lavoro']);
  });
  t.test('actions: bulk applyTagToActiveTasks is idempotent (second run noop)', async () => {
    const tasks = [{ id: 'a', projectId: 'p_hub', tagIds: [] }];
    const ctx = makeCtx({ tasks });
    await exec('folder.applyTagToActiveTasks', { folderId: 'f_lavoro', includeSubfolders: true, tagIds: ['lavoro'], createIfMissing: true }, ctx);
    const r2 = await exec('folder.applyTagToActiveTasks', { folderId: 'f_lavoro', includeSubfolders: true, tagIds: ['lavoro'], createIfMissing: true }, ctx);
    assert.equal(r2.outcome, 'noop');
    assert.equal(ctx.api.calls.updateTask.length, 1);
  });
  t.test('actions: bulk applyTagToActiveTasks caps at 200 and reports remaining', async () => {
    const tasks = Array.from({ length: 201 }, (_, i) => ({ id: 't' + i, projectId: 'p_hub', tagIds: [] }));
    const ctx = makeCtx({ tasks });
    const r = await exec('folder.applyTagToActiveTasks', { folderId: 'f_lavoro', includeSubfolders: false, tagIds: ['lavoro'], createIfMissing: true }, ctx);
    assert.equal(r.outcome, 'ok');
    assert.equal(r.partial, true);
    assert.equal(r.remaining, 1);
    assert.equal(ctx.api.calls.updateTask.length, 200);
    const r2 = await exec('folder.applyTagToActiveTasks', { folderId: 'f_lavoro', includeSubfolders: false, tagIds: ['lavoro'], createIfMissing: true }, ctx);
    assert.equal(r2.outcome, 'ok');
    assert.equal(r2.remaining, 0);
    assert.equal(ctx.api.calls.updateTask.length, 201);
  });
  t.test('actions: bulk preview writes nothing and reports counts', async () => {
    const tasks = Array.from({ length: 3 }, (_, i) => ({ id: 't' + i, projectId: 'p_hub', tagIds: [] }));
    const ctx = makeCtx({ tasks });
    const r = await exec('folder.applyTagToActiveTasks', { folderId: 'f_lavoro', includeSubfolders: false, tagIds: ['lavoro'], createIfMissing: true }, ctx, { preview: true });
    assert.equal(r.outcome, 'dry');
    assert.equal(r.eligible, 3);
    assert.equal(ctx.api.calls.updateTask.length, 0);
    assert.equal(ctx.api.calls.addTag.length, 0);
  });
  t.test('actions: bulk moveTasksToProject moves eligible tasks and skips target', async () => {
    const tasks = [
      { id: 'a', projectId: 'p_hub', tagIds: [] },
      { id: 'b', projectId: 'p_patch', tagIds: [] },
    ];
    const ctx = makeCtx({ tasks });
    const r = await exec('folder.moveTasksToProject', { folderId: 'f_lavoro', includeSubfolders: true, projectId: 'p_other' }, ctx);
    assert.equal(r.outcome, 'ok');
    assert.equal(ctx.api.calls.updateTask.length, 2);
    assert.equal(ctx.api.tasks.every((x) => x.projectId === 'p_other'), true);
    const r2 = await exec('folder.moveTasksToProject', { folderId: 'f_lavoro', includeSubfolders: true, projectId: 'p_other' }, ctx);
    assert.equal(r2.outcome, 'noop');
  });
  t.test('actions: preview for non-bulk reports dry run with describe', async () => {
    const ctx = makeCtx();
    const r = await exec('task.addTags', { tagIds: ['lavoro'] }, ctx, { preview: true });
    assert.equal(r.outcome, 'dry');
    assert.equal(ctx.api.calls.updateTask.length, 0);
    assert.match(r.detail, /add tags/);
  });
  t.test('actions: registry marks irreversible task.delete', () => {
    assert.equal(A.get('task.delete').irreversible, true);
    assert.equal(!!A.get('ui.snack').irreversible, false);
  });
  t.test('actions: describe with lookups resolves names', () => {
    const s = A.describe({ type: 'task.moveToFolder', params: { folderId: 'f_lavoro' } }, { folderName: () => 'Lavoro' });
    assert.match(s, /Lavoro/);
  });
};
