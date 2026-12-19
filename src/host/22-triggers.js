(function (SpA) {
  'use strict';

  var U = SpA.util;

  var SCOPES = ['any', 'root', 'subtask'];
  var FIELDS = [
    'title',
    'notes',
    'projectId',
    'tagIds',
    'dueDay',
    'timeEstimate',
    'isDone',
    'parentId',
    'any',
  ];
  var PROJECT_CHANGE_FIELDS = ['title', 'isArchived', 'isEnableBacklog', 'isHiddenFromMenu', 'theme', 'advancedCfg'];
  var WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];
  var WEEKDAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  function nameOf(id, lookup) {
    if (!id) return '';
    var v = lookup ? lookup(id) : null;
    return v || id;
  }

  function listNames(ids, lookup) {
    return (ids || []).map(function (id) {
      return nameOf(id, lookup);
    }).join(', ');
  }

  function scopeMatches(scope, task) {
    var s = scope || 'any';
    if (s === 'any') return true;
    if (s === 'subtask') return !!(task && task.parentId);
    if (s === 'root') return !(task && task.parentId);
    return false;
  }

  function scopePhrase(scope) {
    if (scope === 'root') return 'a top-level task';
    if (scope === 'subtask') return 'a subtask';
    return 'a task';
  }

  function inFolder(ctx, projectId, folderId, includeSubfolders) {
    var index = ctx && ctx.folders;
    return !!(index && projectId && index.isProjectInFolder(projectId, folderId, includeSubfolders));
  }

  function fieldsLabel(fields) {
    return (fields || [])
      .map(function (f) {
        return f === 'any' ? 'any field' : f === 'dueDay' ? 'due date' : f === 'timeEstimate' ? 'estimate' : f === 'projectId' ? 'project' : f === 'tagIds' ? 'tags' : f;
      })
      .join(', ');
  }

  var entries = [];
  function add(e) {
    entries.push(e);
  }

  var scopeDesc = { type: 'enum', values: SCOPES, default: 'any' };
  var folderParams = {
    folderId: { type: 'string', required: true },
    includeSubfolders: { type: 'boolean', default: true },
  };

  // --- Task triggers ---
  add({
    id: 'task.created',
    group: 'Task',
    name: 'Task created',
    description: 'Fires when a task or subtask is created.',
    params: { scope: scopeDesc },
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.created' && scopeMatches(p.scope, ev.task);
    },
    describe: function (p) {
      return scopePhrase(p.scope) + ' is created';
    },
  });
  add({
    id: 'task.completed',
    group: 'Task',
    name: 'Task completed',
    description: 'Fires when a task or subtask is marked done.',
    params: { scope: scopeDesc },
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.completed' && scopeMatches(p.scope, ev.task);
    },
    describe: function (p) {
      return scopePhrase(p.scope) + ' is completed';
    },
  });
  add({
    id: 'task.reopened',
    group: 'Task',
    name: 'Task reopened',
    description: 'Fires when a completed task is marked not done.',
    params: {},
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.updated' && ev.reopened === true;
    },
    describe: function () {
      return 'a task is reopened';
    },
  });
  add({
    id: 'task.updated',
    group: 'Task',
    name: 'Task updated',
    description: 'Fires when a task changes; optionally filter by changed field.',
    params: {
      fields: { type: 'string[]', itemValues: FIELDS, minItems: 1, default: ['any'] },
    },
    taskRequired: true,
    matches: function (p, ev) {
      if (ev.kind !== 'task.updated') return false;
      var fields = p.fields && p.fields.length ? p.fields : ['any'];
      if (fields.indexOf('any') !== -1) return true;
      var changed = ev.changedFields || [];
      return fields.some(function (f) {
        return changed.indexOf(f) !== -1;
      });
    },
    describe: function (p) {
      var f = p.fields || [];
      if (!f.length || f.indexOf('any') !== -1) return 'a task is updated';
      return 'a task is updated (' + fieldsLabel(f) + ')';
    },
  });
  add({
    id: 'task.deleted',
    group: 'Task',
    name: 'Task deleted',
    description: 'Fires when a task is deleted (uses the last known snapshot).',
    params: {},
    taskRequired: true,
    requiresSnapshot: true,
    matches: function (p, ev) {
      return ev.kind === 'task.deleted';
    },
    describe: function () {
      return 'a task is deleted';
    },
  });
  add({
    id: 'task.tagAdded',
    group: 'Task',
    name: 'Tag added to task',
    description: 'Fires when one or more tags are added to a task.',
    params: { tagIds: { type: 'string[]', minItems: 0, maxItems: 50, default: [] } },
    taskRequired: true,
    matches: function (p, ev) {
      if (ev.kind !== 'task.updated') return false;
      var added = ev.tagsAdded || [];
      if (!added.length) return false;
      var filter = p.tagIds || [];
      if (!filter.length) return true;
      return filter.some(function (id) {
        return added.indexOf(id) !== -1;
      });
    },
    describe: function (p, lookups) {
      var f = p.tagIds || [];
      return 'a tag is added to a task' + (f.length ? ': ' + listNames(f, lookups && lookups.tagTitle) : '');
    },
  });
  add({
    id: 'task.tagRemoved',
    group: 'Task',
    name: 'Tag removed from task',
    description: 'Fires when one or more tags are removed from a task.',
    params: { tagIds: { type: 'string[]', minItems: 0, maxItems: 50, default: [] } },
    taskRequired: true,
    matches: function (p, ev) {
      if (ev.kind !== 'task.updated') return false;
      var removed = ev.tagsRemoved || [];
      if (!removed.length) return false;
      var filter = p.tagIds || [];
      if (!filter.length) return true;
      return filter.some(function (id) {
        return removed.indexOf(id) !== -1;
      });
    },
    describe: function (p, lookups) {
      var f = p.tagIds || [];
      return 'a tag is removed from a task' + (f.length ? ': ' + listNames(f, lookups && lookups.tagTitle) : '');
    },
  });
  add({
    id: 'task.movedToProject',
    group: 'Task',
    name: 'Task moved to project',
    description: 'Fires when a task is moved to another project.',
    params: { projectId: { type: 'string', maxLen: 200 } },
    taskRequired: true,
    matches: function (p, ev) {
      if (ev.kind !== 'task.updated') return false;
      var changed = ev.changedFields || [];
      if (changed.indexOf('projectId') === -1) return false;
      if (!p.projectId) return true;
      return ev.task && ev.task.projectId === p.projectId;
    },
    describe: function (p, lookups) {
      return p.projectId
        ? 'a task is moved to project "' + nameOf(p.projectId, lookups && lookups.projectTitle) + '"'
        : 'a task is moved to another project';
    },
  });
  add({
    id: 'task.movedToFolder',
    group: 'Task',
    name: 'Task moved into folder',
    description: 'Fires when a task is moved into a project inside a folder.',
    params: folderParams,
    taskRequired: true,
    matches: function (p, ev, ctx) {
      if (ev.kind !== 'task.updated') return false;
      if ((ev.changedFields || []).indexOf('projectId') === -1) return false;
      if (!ev.task || !ev.task.projectId) return false;
      if (!inFolder(ctx, ev.task.projectId, p.folderId, p.includeSubfolders)) return false;
      var prevId = ev.previous && ev.previous.projectId;
      if (prevId && inFolder(ctx, prevId, p.folderId, p.includeSubfolders)) return false;
      return true;
    },
    describe: function (p, lookups) {
      return (
        'a task is moved into folder "' +
        nameOf(p.folderId, lookups && lookups.folderName) +
        '"' +
        (p.includeSubfolders !== false ? ' (including subfolders)' : '')
      );
    },
  });
  add({
    id: 'task.scheduled',
    group: 'Task',
    name: 'Task scheduled',
    description: 'Fires when a due date is set or changed on a task.',
    params: {},
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.updated' && (ev.changedFields || []).indexOf('dueDay') !== -1 && !!ev.task && !!ev.task.dueDay;
    },
    describe: function () {
      return 'a task is scheduled (due date set)';
    },
  });
  add({
    id: 'task.unscheduled',
    group: 'Task',
    name: 'Task unscheduled',
    description: 'Fires when the due date is cleared from a task.',
    params: {},
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.updated' && (ev.changedFields || []).indexOf('dueDay') !== -1 && !!ev.task && !ev.task.dueDay;
    },
    describe: function () {
      return 'a task is unscheduled (due date cleared)';
    },
  });
  add({
    id: 'task.trackingStarted',
    group: 'Task',
    name: 'Task tracking started',
    description: 'Fires when time tracking starts on a task.',
    params: {},
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.tracking.started';
    },
    describe: function () {
      return 'time tracking starts on a task';
    },
  });
  add({
    id: 'task.trackingStopped',
    group: 'Task',
    name: 'Task tracking stopped',
    description: 'Fires when time tracking stops on a task.',
    params: {},
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.tracking.stopped';
    },
    describe: function () {
      return 'time tracking stops on a task';
    },
  });
  add({
    id: 'subtask.created',
    group: 'Task',
    name: 'Subtask created',
    description: 'Fires when a subtask is created under a task.',
    params: {},
    taskRequired: true,
    matches: function (p, ev) {
      return ev.kind === 'task.created' && !!(ev.task && ev.task.parentId);
    },
    describe: function () {
      return 'a subtask is created';
    },
  });

  // --- Folder / project triggers ---
  add({
    id: 'folder.taskCreated',
    group: 'Folders & projects',
    name: 'Task created in folder',
    description: 'Fires when a task is created in any project of a folder.',
    params: folderParams,
    taskRequired: true,
    matches: function (p, ev, ctx) {
      return ev.kind === 'task.created' && !!ev.task && inFolder(ctx, ev.task.projectId, p.folderId, p.includeSubfolders);
    },
    describe: function (p, lookups) {
      return (
        'a task is created in folder "' +
        nameOf(p.folderId, lookups && lookups.folderName) +
        '"' +
        (p.includeSubfolders !== false ? ' (including subfolders)' : '')
      );
    },
  });
  add({
    id: 'folder.taskUpdated',
    group: 'Folders & projects',
    name: 'Task updated in folder',
    description: 'Fires when a task in any project of a folder changes.',
    params: folderParams,
    taskRequired: true,
    matches: function (p, ev, ctx) {
      return (
        ev.kind === 'task.updated' &&
        !!ev.task &&
        (ev.changedFields || []).length > 0 &&
        inFolder(ctx, ev.task.projectId, p.folderId, p.includeSubfolders)
      );
    },
    describe: function (p, lookups) {
      return (
        'a task changes in folder "' +
        nameOf(p.folderId, lookups && lookups.folderName) +
        '"' +
        (p.includeSubfolders !== false ? ' (including subfolders)' : '')
      );
    },
  });
  add({
    id: 'project.updated',
    group: 'Folders & projects',
    name: 'Project updated',
    description: 'Fires when project fields change (title, archived or menu visibility).',
    params: { projectId: { type: 'string', maxLen: 200 } },
    taskRequired: false,
    matches: function (p, ev) {
      if (ev.kind !== 'project.updated') return false;
      if (!p.projectId) return true;
      return ev.projectId === p.projectId;
    },
    describe: function (p, lookups) {
      return p.projectId
        ? 'project "' + nameOf(p.projectId, lookups && lookups.projectTitle) + '" is updated'
        : 'a project is updated';
    },
  });

  // --- Time triggers ---
  add({
    id: 'time.daily',
    group: 'Time',
    name: 'Daily schedule',
    description: 'Fires at a time of day on selected weekdays while the app is open.',
    params: {
      time: {
        type: 'string',
        required: true,
        pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$',
        patternError: 'must be HH:MM (24h)',
        default: '09:00',
      },
      weekdays: {
        type: 'number[]',
        minItems: 1,
        maxItems: 7,
        itemMin: 1,
        itemMax: 7,
        itemInteger: true,
        default: WEEKDAYS.slice(),
      },
    },
    taskRequired: false,
    matches: function (p, ev) {
      if (ev.kind !== 'time.daily') return false;
      if (ev.time !== p.time) return false;
      var days = p.weekdays && p.weekdays.length ? p.weekdays : WEEKDAYS;
      return days.indexOf(ev.weekday) !== -1;
    },
    describe: function (p) {
      var days = p.weekdays && p.weekdays.length ? p.weekdays : WEEKDAYS;
      var dayText =
        days.length === 7
          ? 'every day'
          : days
              .slice()
              .sort()
              .map(function (d) {
                return WEEKDAY_NAMES[d];
              })
              .join(', ');
      return 'the time is ' + p.time + ' on ' + dayText;
    },
  });
  add({
    id: 'time.interval',
    group: 'Time',
    name: 'Repeating interval',
    description: 'Fires every N minutes while the app is open.',
    params: { everyMinutes: { type: 'number', integer: true, min: 1, max: 1440, required: true, default: 15 } },
    taskRequired: false,
    matches: function (p, ev) {
      return ev.kind === 'time.interval' && ev.everyMinutes === p.everyMinutes;
    },
    describe: function (p) {
      return 'every ' + p.everyMinutes + ' minute' + (p.everyMinutes === 1 ? '' : 's');
    },
  });
  add({
    id: 'day.changed',
    group: 'Time',
    name: 'Day changed',
    description: 'Fires when the logical day rolls over.',
    params: {},
    taskRequired: false,
    matches: function (p, ev) {
      return ev.kind === 'day.changed';
    },
    describe: function () {
      return 'the day changes';
    },
  });
  add({
    id: 'day.finished',
    group: 'Time',
    name: 'Day finished',
    description: 'Fires when the Finish Day action runs.',
    params: {},
    taskRequired: false,
    matches: function (p, ev) {
      return ev.kind === 'day.finished';
    },
    describe: function () {
      return 'the day is finished';
    },
  });

  // --- Context ---
  add({
    id: 'workcontext.changed',
    group: 'Context',
    name: 'Active context changed',
    description: 'Fires when the active project, tag or Today view changes.',
    params: {
      to: { type: 'enum', values: ['any', 'PROJECT', 'TAG', 'TODAY'], default: 'any' },
      contextId: { type: 'string', maxLen: 200 },
    },
    taskRequired: false,
    matches: function (p, ev) {
      if (ev.kind !== 'workcontext.changed') return false;
      var to = p.to || 'any';
      if (to !== 'any' && (!ev.context || ev.context.type !== to)) return false;
      if (p.contextId && (!ev.context || ev.context.id !== p.contextId)) return false;
      return true;
    },
    describe: function (p, lookups) {
      var to = p.to || 'any';
      var suffix = '';
      if (to === 'PROJECT') suffix = ' to a project';
      else if (to === 'TAG') suffix = ' to a tag';
      else if (to === 'TODAY') suffix = ' to Today';
      if (p.contextId) {
        suffix +=
          ' "' +
          nameOf(
            p.contextId,
            to === 'PROJECT' ? lookups && lookups.projectTitle : to === 'TAG' ? lookups && lookups.tagTitle : null,
          ) +
          '"';
      }
      return 'the active work context changes' + suffix;
    },
  });

  // --- Manual / shortcut ---
  add({
    id: 'manual.run',
    group: 'Manual',
    name: 'Manual run',
    description: 'Runs only when you choose Run now or Dry run.',
    params: {},
    taskRequired: false,
    taskOptional: true,
    matches: function (p, ev) {
      return ev.kind === 'manual.run';
    },
    describe: function () {
      return 'the automation is run manually';
    },
  });
  add({
    id: 'shortcut.run',
    group: 'Manual',
    name: 'Keyboard shortcut',
    description: 'Fires when the shortcut assigned in app settings is pressed; acts on the focused task.',
    params: {},
    taskRequired: false,
    taskOptional: true,
    matches: function (p, ev) {
      return ev.kind === 'shortcut.run';
    },
    describe: function () {
      return 'the automation shortcut is pressed';
    },
  });

  var byId = {};
  entries.forEach(function (e) {
    byId[e.id] = e;
  });

  function makeEvent(kind, fields) {
    return Object.assign({ kind: kind, source: 'hook' }, fields || {});
  }

  function normalizeHook(hook, payload, deps) {
    deps = deps || {};
    var snapshot = deps.snapshot || null;
    var events = [];
    if (!hook) return events;
    var p = payload || {};
    if (hook === 'taskCreated') {
      var t = p.task;
      if (!t) return events;
      if (snapshot) snapshot.set(t);
      events.push(makeEvent('task.created', { hook: hook, task: U.clone(t) }));
      return events;
    }
    if (hook === 'taskComplete') {
      var tc = p.task;
      if (!tc) return events;
      if (snapshot) snapshot.set(tc);
      events.push(makeEvent('task.completed', { hook: hook, task: U.clone(tc) }));
      return events;
    }
    if (hook === 'taskUpdate') {
      var tu = p.task;
      if (!tu) return events;
      var res = snapshot
        ? snapshot.applyUpdate(tu, p.changes || {})
        : { previous: null, current: SpA.snapshot.snapshotOf(tu), hasSnapshot: false, diff: SpA.snapshot.computeDiff(null, SpA.snapshot.snapshotOf(tu), p.changes || {}) };
      events.push(
        makeEvent('task.updated', {
          hook: hook,
          task: U.clone(tu),
          previous: res.previous,
          hasSnapshot: res.hasSnapshot,
          changes: U.clone(p.changes || {}),
          changedFields: res.diff.changedFields,
          tagsAdded: res.diff.tagsAdded,
          tagsRemoved: res.diff.tagsRemoved,
          reopened: res.diff.reopened,
        }),
      );
      return events;
    }
    if (hook === 'taskDelete') {
      var id = p.taskId || (p.task && p.task.id);
      var prev = snapshot && id ? snapshot.remove(id) : null;
      events.push(
        makeEvent('task.deleted', {
          hook: hook,
          taskId: id,
          task: prev ? U.clone(prev) : null,
          previous: prev,
          hasSnapshot: !!prev,
        }),
      );
      return events;
    }
    if (hook === 'currentTaskChange') {
      if (p.previous) events.push(makeEvent('task.tracking.stopped', { hook: hook, task: U.clone(p.previous) }));
      if (p.current) events.push(makeEvent('task.tracking.started', { hook: hook, task: U.clone(p.current) }));
      return events;
    }
    if (hook === 'projectListUpdate') {
      var actionType = p.action && p.action.type;
      var changes = p.changes || (p.action && p.action.changes) || {};
      var changedProjectFields = Object.keys(changes).filter(function (k) {
        return PROJECT_CHANGE_FIELDS.indexOf(k) !== -1;
      });
      if (actionType !== '[Project] Update Project' || !changedProjectFields.length) return events;
      var project = p.project ? U.clone(p.project) : { id: p.projectId || null };
      events.push(
        makeEvent('project.updated', {
          hook: hook,
          projectId: p.projectId || project.id,
          project: project,
          changes: U.clone(changes),
          changedFields: changedProjectFields,
          actionType: actionType,
        }),
      );
      return events;
    }
    if (hook === 'workContextChange') {
      events.push(
        makeEvent('workcontext.changed', {
          hook: hook,
          context: p && p.id ? { id: p.id, type: p.type, title: p.title } : p,
        }),
      );
      return events;
    }
    if (hook === 'dayChange') {
      events.push(makeEvent('day.changed', { hook: hook, todayStr: p.todayStr }));
      return events;
    }
    if (hook === 'finishDay') {
      events.push(makeEvent('day.finished', { hook: hook, date: p.date }));
      return events;
    }
    return events;
  }

  function matches(trigger, ev, ctx) {
    var entry = byId[trigger && trigger.type];
    if (!entry) return false;
    try {
      return !!entry.matches(trigger.params || {}, ev, ctx || {});
    } catch (e) {
      if (typeof console !== 'undefined' && console.error) {
        console.error('[sp-automations] trigger matcher failed: ' + trigger.type, e && e.message ? e.message : e);
      }
      return false;
    }
  }

  SpA.triggers = {
    list: function () {
      return entries.slice();
    },
    get: function (id) {
      return U.hasOwn(byId, id) ? byId[id] : null;
    },
    ids: function () {
      return entries.map(function (e) {
        return e.id;
      });
    },
    matches: matches,
    normalizeHook: normalizeHook,
    PROJECT_CHANGE_FIELDS: PROJECT_CHANGE_FIELDS,
    WEEKDAY_NAMES: WEEKDAY_NAMES,
  };
  SpA.routing = { normalizeHook: normalizeHook };
})(SpA);
