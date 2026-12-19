'use strict';

const assert = require('node:assert/strict');
const { loadHost, loadUi, plain } = require('../harness');

module.exports = async function (t) {
  const SpA = loadHost();
  const { UI } = loadUi({ files: ['strings.js', 'presenter.js'] });
  const P = UI.presenter;

  const lookups = {
    projectTitle: (id) => ({ p_hub: 'Hub', p_patch: 'Patch' })[id] || null,
    tagTitle: (id) => ({ t_lavoro: 'lavoro', t_urgent: 'urgent' })[id] || null,
    folderName: (id) => ({ f_lavoro: 'Lavoro', f_sub: 'Sub' })[id] || null,
  };

  const sampleParams = (entry) => {
    const out = {};
    const desc = entry.params || {};
    for (const k of Object.keys(desc)) {
      const d = desc[k];
      if (Object.prototype.hasOwnProperty.call(d, 'default')) out[k] = JSON.parse(JSON.stringify(d.default));
      else if (d.type === 'string') out[k] = d.required ? 'X' : '';
      else if (d.type === 'string[]') out[k] = d.itemValues ? [d.itemValues[0]] : [];
      else if (d.type === 'number') out[k] = 1;
      else if (d.type === 'enum') out[k] = d.values[0];
      else if (d.type === 'boolean') out[k] = false;
    }
    return out;
  };

  t.test('presenter: catalog matches host trigger registry (ids, groups, names, params)', () => {
    const host = plain(Array.from(SpA.triggers.list(), (e) => ({ id: e.id, group: e.group, name: e.name, params: e.params || {} })));
    const ui = plain(Array.from(P.list('triggers'), (e) => ({ id: e.id, group: e.group, name: e.name, params: e.params || {} })));
    assert.deepEqual(ui, host);
  });
  t.test('presenter: catalog matches host condition registry', () => {
    const host = plain(Array.from(SpA.conditions.list(), (e) => ({ id: e.id, group: e.group, name: e.name, params: e.params || {} })));
    const ui = plain(Array.from(P.list('conditions'), (e) => ({ id: e.id, group: e.group, name: e.name, params: e.params || {} })));
    assert.deepEqual(ui, host);
  });
  t.test('presenter: catalog matches host action registry including irreversible flag', () => {
    const host = plain(Array.from(SpA.actions.list(), (e) => ({ id: e.id, group: e.group, name: e.name, irreversible: !!e.irreversible, taskRequired: !!e.taskRequired, params: e.params || {} })));
    const ui = plain(Array.from(P.list('actions'), (e) => ({ id: e.id, group: e.group, name: e.name, irreversible: !!e.irreversible, taskRequired: !!e.taskRequired, params: e.params || {} })));
    assert.deepEqual(ui, host);
  });

  t.test('presenter: trigger phrases equal host describe for every trigger (default params)', () => {
    for (const e of SpA.triggers.list()) {
      const params = sampleParams(e);
      const hostText = e.describe(params, lookups);
      const uiText = P.triggerPhrase({ type: e.id, params }, lookups);
      assert.equal(uiText, hostText, 'trigger ' + e.id);
    }
  });
  t.test('presenter: condition phrases equal host describe for every condition (default params)', () => {
    for (const e of SpA.conditions.list()) {
      const params = sampleParams(e);
      const hostText = e.describe(params, lookups);
      const uiText = P.conditionPhrase({ type: e.id, params, negate: false }, lookups);
      assert.equal(uiText, hostText, 'condition ' + e.id);
    }
  });
  t.test('presenter: action phrases equal host describe for every action (default params)', () => {
    for (const e of SpA.actions.list()) {
      const params = sampleParams(e);
      const hostText = e.describe(params, lookups);
      const uiText = P.actionPhrase({ type: e.id, params }, lookups);
      assert.equal(uiText, hostText, 'action ' + e.id);
    }
  });

  t.test('presenter: trigger phrase variants (fields, weekdays, context, folder, project)', () => {
    assert.equal(P.triggerPhrase({ type: 'task.updated', params: { fields: ['title', 'dueDay'] } }, lookups), 'a task is updated (title, due date)');
    assert.equal(P.triggerPhrase({ type: 'task.updated', params: { fields: ['any'] } }, lookups), 'a task is updated');
    assert.equal(P.triggerPhrase({ type: 'time.daily', params: { time: '08:30', weekdays: [5] } }, lookups), 'the time is 08:30 on Friday');
    assert.equal(P.triggerPhrase({ type: 'time.interval', params: { everyMinutes: 1 } }, lookups), 'every 1 minute');
    assert.equal(P.triggerPhrase({ type: 'time.interval', params: { everyMinutes: 15 } }, lookups), 'every 15 minutes');
    assert.equal(P.triggerPhrase({ type: 'task.tagAdded', params: { tagIds: ['t_lavoro'] } }, lookups), 'a tag is added to a task: lavoro');
    assert.equal(P.triggerPhrase({ type: 'task.tagRemoved', params: { tagIds: [] } }, lookups), 'a tag is removed from a task');
    assert.equal(P.triggerPhrase({ type: 'task.movedToProject', params: { projectId: 'p_hub' } }, lookups), 'a task is moved to project "Hub"');
    assert.equal(P.triggerPhrase({ type: 'task.movedToProject', params: {} }, lookups), 'a task is moved to another project');
    assert.equal(P.triggerPhrase({ type: 'task.movedToFolder', params: { folderId: 'f_lavoro', includeSubfolders: false } }, lookups), 'a task is moved into folder "Lavoro"');
    assert.equal(P.triggerPhrase({ type: 'folder.taskCreated', params: { folderId: 'f_lavoro', includeSubfolders: true } }, lookups), 'a task is created in folder "Lavoro" (including subfolders)');
    assert.equal(P.triggerPhrase({ type: 'folder.taskUpdated', params: { folderId: 'f_sub' } }, lookups), 'a task changes in folder "Sub" (including subfolders)');
    assert.equal(P.triggerPhrase({ type: 'project.updated', params: { projectId: 'p_hub' } }, lookups), 'project "Hub" is updated');
    assert.equal(P.triggerPhrase({ type: 'project.updated', params: {} }, lookups), 'a project is updated');
    assert.equal(P.triggerPhrase({ type: 'workcontext.changed', params: { to: 'PROJECT', contextId: 'p_hub' } }, lookups), 'the active work context changes to a project "Hub"');
    assert.equal(P.triggerPhrase({ type: 'workcontext.changed', params: { to: 'TODAY' } }, lookups), 'the active work context changes to Today');
    assert.equal(P.triggerPhrase({ type: 'task.created', params: { scope: 'root' } }, lookups), 'a top-level task is created');
    assert.equal(P.triggerPhrase({ type: 'task.completed', params: { scope: 'subtask' } }, lookups), 'a subtask is completed');
    assert.equal(P.triggerPhrase({ type: 'manual.run', params: {} }, lookups), 'the automation is run manually');
    assert.equal(P.triggerPhrase({ type: 'shortcut.run', params: {} }, lookups), 'the automation shortcut is pressed');
  });

  t.test('presenter: condition phrase variants and negation', () => {
    assert.equal(P.conditionPhrase({ type: 'task.title', params: { match: 'startsWith', value: 'Fix' }, negate: false }, lookups), 'task title starts with "Fix"');
    assert.equal(P.conditionPhrase({ type: 'task.title', params: { match: 'regex', value: '^a' }, negate: true }, lookups), 'NOT task title matches regex "^a"');
    assert.equal(P.conditionPhrase({ type: 'task.notes', params: { match: 'contains', value: 'todo' }, negate: false }, lookups), 'task notes contains "todo"');
    assert.equal(P.conditionPhrase({ type: 'task.project', params: { op: 'isNot', projectIds: ['p_hub', 'p_patch'] }, negate: false }, lookups), 'project is not "Hub" or "Patch"');
    assert.equal(P.conditionPhrase({ type: 'task.project', params: { op: 'in', projectIds: ['p_hub', 'p_patch'] }, negate: false }, lookups), 'project is one of "Hub", "Patch"');
    assert.equal(P.conditionPhrase({ type: 'task.tags', params: { match: 'hasAll', tagIds: ['t_lavoro'] }, negate: false }, lookups), 'task has all tags: lavoro');
    assert.equal(P.conditionPhrase({ type: 'task.tags', params: { match: 'hasNone', tagIds: [] }, negate: false }, lookups), 'task has no tags');
    assert.equal(P.conditionPhrase({ type: 'task.dueDay', params: { op: 'withinDays', days: 3 }, negate: false }, lookups), 'task is due within 3 day(s)');
    assert.equal(P.conditionPhrase({ type: 'task.dueDay', params: { op: 'before', date: '2026-12-31' }, negate: false }, lookups), 'task is due before 2026-12-31');
    assert.equal(P.conditionPhrase({ type: 'task.age', params: { op: 'newerThan', amount: 2, unit: 'hour' }, negate: false }, lookups), 'task was created less than 2 hour(s) ago');
    assert.equal(P.conditionPhrase({ type: 'time.weekday', params: { weekdays: [5, 1] }, negate: false }, lookups), 'weekday is Monday, Friday');
    assert.equal(P.conditionPhrase({ type: 'context.active', params: { type: 'PROJECT', id: 'p_hub' }, negate: false }, lookups), 'active context is a project "Hub"');
    assert.equal(P.conditionPhrase({ type: 'context.active', params: { type: 'TODAY' }, negate: true }, lookups), 'NOT active context is Today');
    assert.equal(P.conditionPhrase({ type: 'counter.value', params: { counterId: 'done', op: 'gt', value: 3 }, negate: false }, lookups), 'counter "done" is greater than 3');
    assert.equal(P.conditionPhrase({ type: 'event.changedFields', params: { fields: ['title', 'tagIds'] }, negate: false }, lookups), 'changed fields include: title, tagIds');
  });

  t.test('presenter: action phrase variants', () => {
    assert.equal(P.actionPhrase({ type: 'task.addTags', params: { tagIds: ['t_lavoro', 't_urgent'] } }, lookups), 'add tags: lavoro, urgent');
    assert.equal(P.actionPhrase({ type: 'task.setNotes', params: { mode: 'append', text: 'x' } }, lookups), 'append to notes "x"');
    assert.equal(P.actionPhrase({ type: 'task.setDueDay', params: { mode: 'inDays', days: 2 } }, lookups), 'set due date in 2 day(s)');
    assert.equal(P.actionPhrase({ type: 'task.setDueDay', params: { mode: 'clear' } }, lookups), 'clear due date');
    assert.equal(P.actionPhrase({ type: 'task.setTimeEstimate', params: { mode: 'add', minutes: 30 } }, lookups), 'add 30 min to estimate');
    assert.equal(P.actionPhrase({ type: 'task.moveToFolder', params: { folderId: 'f_lavoro', projectId: 'p_hub' } }, lookups), 'move task to folder "Lavoro" (project Hub)');
    assert.equal(P.actionPhrase({ type: 'task.create', params: { title: 'Follow-up', projectId: 'p_hub' } }, lookups), 'create task "Follow-up" in project p_hub');
    assert.equal(P.actionPhrase({ type: 'folder.applyTagToActiveTasks', params: { folderId: 'f_lavoro', tagIds: ['t_lavoro'], includeSubfolders: false } }, lookups), 'add tags (lavoro) to active tasks in folder "Lavoro"');
    assert.equal(P.actionPhrase({ type: 'folder.moveTasksToProject', params: { folderId: 'f_lavoro', projectId: 'p_patch' } }, lookups), 'move active tasks in folder "Lavoro" (including subfolders) to project "Patch"');
    assert.equal(P.actionPhrase({ type: 'focus.overlay', params: { visible: false } }, lookups), 'hide focus overlay');
    assert.equal(P.actionPhrase({ type: 'context.setActive', params: { type: 'PROJECT', id: 'p_hub' } }, lookups), 'switch active project to "Hub"');
    assert.equal(P.actionPhrase({ type: 'context.setActive', params: { type: 'TAG', id: 't_lavoro' } }, lookups), 'switch active tag to "lavoro"');
    assert.equal(P.actionPhrase({ type: 'context.setActive', params: { type: 'TODAY' } }, lookups), 'switch active context to Today');
    assert.equal(P.actionPhrase({ type: 'ui.dialog', params: { title: 'Hi', message: 'Body' } }, lookups), 'show dialog "Hi": Body');
  });

  t.test('presenter: sentence for a full rule with all conditions and actions', () => {
    const r = {
      trigger: { type: 'task.updated', params: { fields: ['title'] } },
      conditions: { combinator: 'any', items: [
        { type: 'task.title', params: { match: 'contains', value: '[P]' }, negate: false },
        { type: 'task.tags', params: { match: 'hasAny', tagIds: ['t_lavoro'] }, negate: true },
      ] },
      actions: [
        { type: 'task.addTags', params: { tagIds: ['t_urgent'] } },
        { type: 'ui.snack', params: { message: 'Moved' } },
      ],
    };
    const s = P.sentence(r, lookups);
    assert.equal(s.when, 'a task is updated (title)');
    assert.deepEqual(plain(s.ifs), ['task title contains "[P]"', 'NOT task has any tag: lavoro']);
    assert.deepEqual(plain(s.then), ['add tags: urgent', 'show message "Moved"']);
    assert.equal(
      s.text,
      'When a task is updated (title) · If task title contains "[P]" or NOT task has any tag: lavoro · Then add tags: urgent; show message "Moved"',
    );
  });

  t.test('presenter: sentence omits If without conditions and joins all with and', () => {
    const r = {
      trigger: { type: 'task.created', params: { scope: 'any' } },
      conditions: { combinator: 'all', items: [
        { type: 'task.isDone', params: {}, negate: false },
        { type: 'task.hasSubtasks', params: {}, negate: false },
      ] },
      actions: [{ type: 'task.markDone', params: {} }],
    };
    const s = P.sentence(r, lookups);
    assert.equal(s.text, 'When a task is created · If task is done and task has subtasks · Then mark task done');
    const bare = P.sentence({ trigger: { type: 'manual.run', params: {} }, conditions: { combinator: 'all', items: [] }, actions: [] }, lookups);
    assert.equal(bare.text, 'When the automation is run manually · Then (no actions yet)');
  });

  t.test('presenter: groups keep catalog order and cover every entry', () => {
    for (const kind of ['triggers', 'conditions', 'actions']) {
      const gs = P.groups(kind);
      const total = gs.reduce((n, g) => n + g.items.length, 0);
      assert.equal(total, P.list(kind).length, kind);
      const names = gs.map((g) => g.group);
      assert.equal(new Set(names).size, names.length, 'unique groups in ' + kind);
    }
  });

  t.test('presenter: default params come from descriptor defaults', () => {
    assert.deepEqual(plain(P.defaultParams('triggers', 'task.created')), { scope: 'any' });
    assert.deepEqual(plain(P.defaultParams('triggers', 'time.daily')), { time: '09:00', weekdays: [1, 2, 3, 4, 5, 6, 7] });
    assert.deepEqual(plain(P.defaultParams('conditions', 'task.tags')), { match: 'hasAny', tagIds: [] });
    assert.deepEqual(plain(P.defaultParams('actions', 'task.setTimeEstimate')), { mode: 'set', minutes: 15 });
    assert.equal(P.newTrigger('nope'), null);
    assert.equal(P.newCondition('nope'), null);
    assert.equal(P.newAction('nope'), null);
    assert.deepEqual(plain(P.newCondition('task.isDone')), { type: 'task.isDone', params: {}, negate: false });
  });

  t.test('presenter: draft creation, cloning and dirty detection ignore meta', () => {
    const d = P.newDraft();
    assert.match(d.id, /^r_[a-z0-9]{6,20}$/);
    assert.equal(d.isEnabled, true);
    assert.equal(d.options.maxPerMinute, 20);
    assert.equal(d.meta.lastOutcome, 'nomatch');
    const c = P.cloneDraft(d);
    c.meta.runCount = 9;
    assert.equal(P.isDirty(d, c), false, 'meta-only change is not dirty');
    c.actions.push({ type: 'ui.snack', params: { message: 'x', snackType: 'SUCCESS' } });
    assert.equal(P.isDirty(d, c), true);
    assert.equal(P.isDirty(d, null), true);
    assert.equal(P.isDirty(null, null), false);
  });

  t.test('presenter: validateDraft accepts a valid draft and flags irreversible actions', () => {
    const d = P.newDraft();
    d.name = 'Valid';
    d.actions = [{ type: 'task.delete', params: {} }];
    const v = P.validateDraft(d);
    assert.equal(v.ok, true);
    assert.deepEqual(plain(v.irreversible), [0]);
    d.actions = [{ type: 'task.addTags', params: { tagIds: ['t_lavoro'], createIfMissing: true } }];
    assert.deepEqual(plain(P.validateDraft(d).irreversible), []);
  });

  t.test('presenter: validateDraft rejects missing name, missing actions, unknown entries', () => {
    const d = P.newDraft();
    d.name = '';
    let v = P.validateDraft(d);
    assert.equal(v.ok, false);
    const paths = v.errors.map((e) => e.path);
    assert.ok(paths.includes('name'));
    assert.ok(paths.includes('actions'));
    const b = P.newDraft();
    b.name = 'X';
    b.trigger = { type: 'nope', params: {} };
    b.conditions = { combinator: 'some', items: [{ type: 'nope', params: {} }] };
    b.actions = [{ type: 'nope', params: {} }];
    v = P.validateDraft(b);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => /unknown trigger/.test(e.message)));
    assert.ok(v.errors.some((e) => e.path === 'conditions.combinator'));
    assert.ok(v.errors.some((e) => /unknown condition/.test(e.message)));
    assert.ok(v.errors.some((e) => /unknown action/.test(e.message)));
  });

  t.test('presenter: validateDraft enforces required params, bounds and regex guards', () => {
    const d = P.newDraft();
    d.name = 'Params';
    d.actions = [{ type: 'task.moveToProject', params: {} }];
    let v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => e.path === 'actions[0].params.projectId' && /required/.test(e.message)));
    d.actions = [{ type: 'ui.snack', params: { message: 'x', snackType: 'NOPE' } }];
    v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => /must be one of/.test(e.message)));
    d.actions = [{ type: 'counter.increment', params: { counterId: 'c', by: 0 } }];
    v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => /must be >= 1/.test(e.message)));
    d.actions = [{ type: 'ui.snack', params: { message: 'x' } }];
    d.trigger = { type: 'time.daily', params: { time: '25:00', weekdays: [1] } };
    v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => /HH:MM/.test(e.message)));
    d.trigger = { type: 'task.created', params: { scope: 'any' } };
    d.conditions = { combinator: 'all', items: [{ type: 'task.title', params: { match: 'regex', value: '(a+)+$' }, negate: false }] };
    v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => /catastrophic/.test(e.message)));
    d.conditions = { combinator: 'all', items: [{ type: 'task.title', params: { match: 'regex', value: '[' }, negate: false }] };
    v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => /valid regular expression/.test(e.message)));
    d.conditions = { combinator: 'all', items: [] };
    d.options = { onError: 'explode', maxPerMinute: 0 };
    v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => e.path === 'options.onError'));
    assert.ok(v.errors.some((e) => e.path === 'options.maxPerMinute'));
  });

  t.test('presenter: validateDraft enforces caps on conditions and actions', () => {
    const d = P.newDraft();
    d.name = 'Caps';
    d.conditions = { combinator: 'all', items: Array.from({ length: 11 }, () => ({ type: 'task.isDone', params: {}, negate: false })) };
    d.actions = Array.from({ length: 16 }, () => ({ type: 'task.markDone', params: {} }));
    const v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => /too many conditions/.test(e.message)));
    assert.ok(v.errors.some((e) => /too many actions/.test(e.message)));
  });

  t.test('presenter: validateDraft enforces name length and maxPerMinute cap', () => {
    const d = P.newDraft();
    d.name = 'x'.repeat(81);
    d.actions = [{ type: 'task.markDone', params: {} }];
    d.options = { onError: 'continue', maxPerMinute: 121 };
    const v = P.validateDraft(d);
    assert.ok(v.errors.some((e) => e.path === 'name' && /too long/.test(e.message)));
    assert.ok(v.errors.some((e) => e.path === 'options.maxPerMinute'));
  });

  t.test('presenter: isParamVisible hides irrelevant params by selection', () => {
    assert.equal(P.isParamVisible('conditions', 'task.dueDay', 'days', { op: 'withinDays' }), true);
    assert.equal(P.isParamVisible('conditions', 'task.dueDay', 'days', { op: 'today' }), false);
    assert.equal(P.isParamVisible('conditions', 'task.dueDay', 'date', { op: 'before' }), true);
    assert.equal(P.isParamVisible('conditions', 'task.dueDay', 'date', { op: 'overdue' }), false);
    assert.equal(P.isParamVisible('actions', 'task.setDueDay', 'days', { mode: 'inDays' }), true);
    assert.equal(P.isParamVisible('actions', 'task.setDueDay', 'date', { mode: 'today' }), false);
    assert.equal(P.isParamVisible('actions', 'task.moveToFolder', 'projectId', {}), false);
    assert.equal(P.isParamVisible('triggers', 'workcontext.changed', 'contextId', { to: 'PROJECT' }), true);
    assert.equal(P.isParamVisible('triggers', 'workcontext.changed', 'contextId', { to: 'TODAY' }), false);
    assert.equal(P.isParamVisible('conditions', 'context.active', 'id', { type: 'TAG' }), true);
    assert.equal(P.isParamVisible('conditions', 'task.title', 'value', {}), true);
  });

  t.test('presenter: param labels come from strings and fall back to raw key', () => {
    assert.equal(P.paramLabel('folderId'), 'Folder');
    assert.equal(P.paramLabel('tagIds'), 'Tags');
    assert.equal(P.paramLabel('unknownKey'), 'unknownKey');
  });

  t.test('presenter: string table interpolation and unknown keys', () => {
    assert.equal(UI.t('home.emptyTitle'), 'No automations yet');
    assert.equal(UI.t('importExport.importDone', { imported: 2, skipped: 1 }), 'Imported 2 automation(s), skipped 1.');
    assert.equal(UI.t('outcomes.dry'), 'dry run');
    assert.equal(UI.t('outcomes.no-snapshot'), 'no snapshot');
    assert.equal(UI.t('not.a.key'), 'not.a.key');
  });

  t.test('presenter: every catalog entry exposes a non-empty UI label and description', () => {
    for (const kind of ['triggers', 'conditions', 'actions']) {
      for (const e of P.list(kind)) {
        assert.ok(e.name && e.name.length > 0, kind + ' name ' + e.id);
        assert.ok(e.description && e.description.length > 0, kind + ' description ' + e.id);
        assert.ok(e.group && e.group.length > 0, kind + ' group ' + e.id);
      }
    }
  });

  t.test('presenter: sentence phrases contain no unresolved template or undefined', () => {
    for (const kind of ['triggers', 'conditions', 'actions']) {
      for (const e of P.list(kind)) {
        const params = sampleParams(e);
        let text;
        if (kind === 'triggers') text = P.triggerPhrase({ type: e.id, params }, lookups);
        else if (kind === 'conditions') text = P.conditionPhrase({ type: e.id, params, negate: false }, lookups);
        else text = P.actionPhrase({ type: e.id, params }, lookups);
        assert.equal(/undefined/.test(text), false, e.id + ': ' + text);
        assert.equal(text.length > 0, true, e.id);
      }
    }
  });
};
