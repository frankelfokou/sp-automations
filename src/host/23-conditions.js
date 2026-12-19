(function (SpA) {
  'use strict';

  var U = SpA.util;
  var S = SpA.schema;

  var DANGEROUS_REGEX = /(\([^)]*[+*{][^)]*\))[+*{]/;

  function checkRegex(pattern) {
    if (typeof pattern !== 'string') return 'must be a string';
    if (pattern.length > S.LIMITS.maxRegex) return 'is too long (max ' + S.LIMITS.maxRegex + ' chars)';
    if (DANGEROUS_REGEX.test(pattern)) return 'contains nested quantifiers that may cause catastrophic backtracking';
    try {
      new RegExp(pattern, 'i');
    } catch (e) {
      return 'is not a valid regular expression';
    }
    return null;
  }

  function textMatch(match, value, text) {
    var v = String(text || '');
    var needle = String(value);
    if (match === 'regex') return new RegExp(needle, 'i').test(v);
    if (match === 'startsWith') return v.toLowerCase().startsWith(needle.toLowerCase());
    if (match === 'endsWith') return v.toLowerCase().endsWith(needle.toLowerCase());
    if (match === 'equals') return v.toLowerCase() === needle.toLowerCase();
    return v.toLowerCase().indexOf(needle.toLowerCase()) !== -1;
  }

  function matchLabel(match) {
    if (match === 'startsWith') return 'starts with';
    if (match === 'endsWith') return 'ends with';
    if (match === 'equals') return 'equals';
    if (match === 'regex') return 'matches regex';
    return 'contains';
  }

  function getTask(ctx) {
    return (ctx && ctx.task) || (ctx && ctx.event && ctx.event.task) || null;
  }
  function getProject(ctx) {
    return (ctx && ctx.project) || (ctx && ctx.event && ctx.event.project) || null;
  }
  function names(ids, lookup) {
    return (ids || [])
      .map(function (id) {
        var v = lookup ? lookup(id) : null;
        return v || id;
      })
      .join(', ');
  }
  function todayOf(ctx) {
    return (ctx && ctx.todayStr) || U.dateStr((ctx && ctx.now) || Date.now());
  }
  function compare(op, a, b) {
    if (op === 'lt') return a < b;
    if (op === 'lte') return a <= b;
    if (op === 'eq') return a === b;
    if (op === 'gte') return a >= b;
    if (op === 'gt') return a > b;
    if (op === 'ne') return a !== b;
    return false;
  }
  function opLabel(op) {
    return { lt: 'less than', lte: 'at most', eq: 'equal to', gte: 'at least', gt: 'greater than', ne: 'not' }[op] || op;
  }
  function minutesLabel(ms) {
    var m = Math.round((ms || 0) / 60000);
    return m + (m === 1 ? ' minute' : ' minutes');
  }

  var entries = [];
  function add(e) {
    entries.push(e);
  }

  var textParams = {
    match: { type: 'enum', values: ['contains', 'startsWith', 'endsWith', 'equals', 'regex'], default: 'contains' },
    value: { type: 'string', required: true },
  };
  function regexRule(p) {
    if (p.match === 'regex') {
      var e = checkRegex(p.value);
      if (e) return [e];
    }
    return [];
  }

  add({
    id: 'task.title',
    group: 'Task',
    name: 'Task title',
    description: 'Checks the task title text.',
    params: textParams,
    customValidate: regexRule,
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && textMatch(p.match, p.value, t.title);
    },
    describe: function (p) {
      return 'task title ' + matchLabel(p.match) + ' "' + p.value + '"';
    },
  });
  add({
    id: 'task.notes',
    group: 'Task',
    name: 'Task notes',
    description: 'Checks the task notes text.',
    params: {
      match: { type: 'enum', values: ['contains', 'regex'], default: 'contains' },
      value: { type: 'string', required: true },
    },
    customValidate: regexRule,
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && textMatch(p.match, p.value, t.notes || '');
    },
    describe: function (p) {
      return 'task notes ' + matchLabel(p.match) + ' "' + p.value + '"';
    },
  });
  add({
    id: 'task.project',
    group: 'Task',
    name: 'Task project',
    description: 'Checks the task project.',
    params: {
      op: { type: 'enum', values: ['is', 'isNot', 'in'], default: 'is' },
      projectIds: { type: 'string[]', minItems: 1, maxItems: 50, required: true },
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      if (!t || !t.projectId) return false;
      var ids = p.projectIds || [];
      if (p.op === 'isNot') return ids.indexOf(t.projectId) === -1;
      return ids.indexOf(t.projectId) !== -1;
    },
    describe: function (p, lookups) {
      var names = p.projectIds.map(function (id) {
        var v = lookups && lookups.projectTitle ? lookups.projectTitle(id) : null;
        return '"' + (v || id) + '"';
      });
      if (p.op === 'isNot') return 'project is not ' + names.join(' or ');
      if (p.op === 'in') return 'project is one of ' + names.join(', ');
      return 'project is ' + (names[0] || '""');
    },
  });
  add({
    id: 'task.folder',
    group: 'Task',
    name: 'Task folder',
    description: 'Checks that the task is in a project inside a folder.',
    params: {
      folderId: { type: 'string', required: true },
      includeSubfolders: { type: 'boolean', default: true },
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      var idx = ctx && ctx.folders;
      return !!(t && idx && t.projectId && idx.isProjectInFolder(t.projectId, p.folderId, p.includeSubfolders));
    },
    describe: function (p, lookups) {
      var n = (lookups && lookups.folderName && lookups.folderName(p.folderId)) || p.folderId;
      return 'task is in folder "' + n + '"' + (p.includeSubfolders !== false ? ' (including subfolders)' : '');
    },
  });
  add({
    id: 'task.tags',
    group: 'Task',
    name: 'Task tags',
    description: 'Checks tags on the task.',
    params: {
      match: { type: 'enum', values: ['hasAll', 'hasAny', 'hasNone'], default: 'hasAny' },
      tagIds: { type: 'string[]', minItems: 0, maxItems: 50, default: [] },
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      if (!t) return false;
      var taskTags = Array.isArray(t.tagIds) ? t.tagIds : [];
      var ids = p.tagIds || [];
      if (p.match === 'hasNone') {
        if (!ids.length) return taskTags.length === 0;
        return !ids.some(function (id) {
          return taskTags.indexOf(id) !== -1;
        });
      }
      if (!ids.length) return false;
      if (p.match === 'hasAll') {
        return ids.every(function (id) {
          return taskTags.indexOf(id) !== -1;
        });
      }
      return ids.some(function (id) {
        return taskTags.indexOf(id) !== -1;
      });
    },
    describe: function (p, lookups) {
      var list = names(p.tagIds, lookups && lookups.tagTitle);
      if (p.match === 'hasNone') return list ? 'task has none of the tags: ' + list : 'task has no tags';
      if (p.match === 'hasAll') return 'task has all tags: ' + list;
      return 'task has any tag: ' + list;
    },
  });
  add({
    id: 'task.timeEstimate',
    group: 'Task',
    name: 'Task time estimate',
    description: 'Compares the task time estimate (ms) with a value.',
    params: {
      op: { type: 'enum', values: ['lt', 'lte', 'eq', 'gte', 'gt'], default: 'gte' },
      ms: { type: 'number', integer: true, min: 0, required: true, max: 1000000000000 },
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && compare(p.op, t.timeEstimate || 0, p.ms);
    },
    describe: function (p) {
      return 'time estimate is ' + opLabel(p.op) + ' ' + minutesLabel(p.ms);
    },
  });
  add({
    id: 'task.timeSpent',
    group: 'Task',
    name: 'Task time spent',
    description: 'Compares the task time spent (ms) with a value.',
    params: {
      op: { type: 'enum', values: ['lt', 'lte', 'eq', 'gte', 'gt'], default: 'gte' },
      ms: { type: 'number', integer: true, min: 0, required: true, max: 1000000000000 },
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && compare(p.op, t.timeSpent || 0, p.ms);
    },
    describe: function (p) {
      return 'time spent is ' + opLabel(p.op) + ' ' + minutesLabel(p.ms);
    },
  });
  add({
    id: 'task.dueDay',
    group: 'Task',
    name: 'Task due date',
    description: 'Checks the task due date relative to today.',
    params: {
      op: {
        type: 'enum',
        values: ['today', 'tomorrow', 'withinDays', 'overdue', 'empty', 'notEmpty', 'before', 'after'],
        default: 'today',
      },
      days: { type: 'number', integer: true, min: 1, max: 365, default: 1 },
      date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', patternError: 'must be YYYY-MM-DD' },
    },
    customValidate: function (p) {
      var errs = [];
      if ((p.op === 'before' || p.op === 'after') && !p.date) errs.push('date is required for before/after');
      if (p.date && !U.parseDateStr(p.date)) errs.push('date is not a valid calendar date');
      return errs;
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      if (!t) return false;
      var due = t.dueDay || '';
      var today = todayOf(ctx);
      if (p.op === 'empty') return !due;
      if (p.op === 'notEmpty') return !!due;
      if (!due) return false;
      if (p.op === 'today') return due === today;
      if (p.op === 'tomorrow') return due === U.addDays(today, 1);
      if (p.op === 'overdue') return due < today;
      if (p.op === 'withinDays') {
        var limit = U.addDays(today, p.days || 1);
        return due >= today && due <= limit;
      }
      if (p.op === 'before') return !!p.date && due < p.date;
      if (p.op === 'after') return !!p.date && due > p.date;
      return false;
    },
    describe: function (p) {
      if (p.op === 'empty') return 'task has no due date';
      if (p.op === 'notEmpty') return 'task has a due date';
      if (p.op === 'today') return 'task is due today';
      if (p.op === 'tomorrow') return 'task is due tomorrow';
      if (p.op === 'overdue') return 'task is overdue';
      if (p.op === 'withinDays') return 'task is due within ' + (p.days || 1) + ' day(s)';
      if (p.op === 'before') return 'task is due before ' + p.date;
      if (p.op === 'after') return 'task is due after ' + p.date;
      return 'task due date matches';
    },
  });
  add({
    id: 'task.isDone',
    group: 'Task',
    name: 'Task is done',
    description: 'True when the task is done.',
    params: {},
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && t.isDone === true;
    },
    describe: function () {
      return 'task is done';
    },
  });
  add({
    id: 'task.isSubtask',
    group: 'Task',
    name: 'Task is subtask',
    description: 'True when the task has a parent.',
    params: {},
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && !!t.parentId;
    },
    describe: function () {
      return 'task is a subtask';
    },
  });
  add({
    id: 'task.hasSubtasks',
    group: 'Task',
    name: 'Task has subtasks',
    description: 'True when the task has at least one subtask.',
    params: {},
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && Array.isArray(t.subTaskIds) && t.subTaskIds.length > 0;
    },
    describe: function () {
      return 'task has subtasks';
    },
  });
  add({
    id: 'task.age',
    group: 'Task',
    name: 'Task age',
    description: 'Compares the task creation age.',
    params: {
      op: { type: 'enum', values: ['olderThan', 'newerThan'], default: 'olderThan' },
      amount: { type: 'number', integer: true, min: 1, max: 100000, required: true, default: 1 },
      unit: { type: 'enum', values: ['minute', 'hour', 'day'], default: 'day' },
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      if (!t || !U.isFiniteNum(t.created)) return false;
      return compareAge(p, t.created, ctx);
    },
    describe: function (p) {
      return 'task was created ' + (p.op === 'newerThan' ? 'less than ' : 'more than ') + p.amount + ' ' + p.unit + '(s) ago';
    },
  });
  add({
    id: 'task.updatedAge',
    group: 'Task',
    name: 'Task updated age',
    description: 'Compares the task last-updated age.',
    params: {
      op: { type: 'enum', values: ['olderThan', 'newerThan'], default: 'olderThan' },
      amount: { type: 'number', integer: true, min: 1, max: 100000, required: true, default: 1 },
      unit: { type: 'enum', values: ['minute', 'hour', 'day'], default: 'day' },
    },
    check: function (p, ctx) {
      var t = getTask(ctx);
      if (!t) return false;
      var stamp = U.isFiniteNum(t.updated) ? t.updated : t.created;
      if (!U.isFiniteNum(stamp)) return false;
      return compareAge(p, stamp, ctx);
    },
    describe: function (p) {
      return 'task was updated ' + (p.op === 'newerThan' ? 'less than ' : 'more than ') + p.amount + ' ' + p.unit + '(s) ago';
    },
  });
  function compareAge(p, stamp, ctx) {
    var unitMs = p.unit === 'minute' ? 60000 : p.unit === 'hour' ? 3600000 : 86400000;
    var now = (ctx && ctx.now) || Date.now();
    var age = now - stamp;
    return p.op === 'newerThan' ? age < p.amount * unitMs : age > p.amount * unitMs;
  }
  add({
    id: 'task.isRecurring',
    group: 'Task',
    name: 'Task is recurring',
    description: 'True when the task belongs to a recurring task configuration.',
    params: {},
    check: function (p, ctx) {
      var t = getTask(ctx);
      return !!t && !!t.repeatCfgId;
    },
    describe: function () {
      return 'task is recurring';
    },
  });
  add({
    id: 'event.changedFields',
    group: 'Event',
    name: 'Event changed fields',
    description: 'Checks which fields changed in a task update event.',
    params: {
      fields: {
        type: 'string[]',
        itemValues: ['any', 'title', 'notes', 'projectId', 'tagIds', 'dueDay', 'timeEstimate', 'isDone', 'parentId'],
        minItems: 1,
        required: true,
        default: ['any'],
      },
    },
    check: function (p, ctx) {
      var ev = ctx && ctx.event;
      if (!ev) return false;
      var fields = p.fields || [];
      if (fields.indexOf('any') !== -1) return true;
      var changed = ev.changedFields || [];
      return fields.some(function (f) {
        return changed.indexOf(f) !== -1;
      });
    },
    describe: function (p) {
      return 'changed fields include: ' + (p.fields || []).join(', ');
    },
  });
  add({
    id: 'project.isArchived',
    group: 'Project',
    name: 'Project is archived',
    description: 'Checks the project in the event context.',
    params: {},
    check: function (p, ctx) {
      var pr = getProject(ctx);
      return !!pr && pr.isArchived === true;
    },
    describe: function () {
      return 'project is archived';
    },
  });
  add({
    id: 'project.title',
    group: 'Project',
    name: 'Project title',
    description: 'Checks the project title in the event context.',
    params: textParams,
    customValidate: regexRule,
    check: function (p, ctx) {
      var pr = getProject(ctx);
      return !!pr && textMatch(p.match, p.value, pr.title || '');
    },
    describe: function (p) {
      return 'project title ' + matchLabel(p.match) + ' "' + p.value + '"';
    },
  });
  add({
    id: 'time.weekday',
    group: 'Time',
    name: 'Day of week',
    description: 'Checks the current weekday (ISO 1=Monday .. 7=Sunday).',
    params: {
      weekdays: {
        type: 'number[]',
        minItems: 1,
        maxItems: 7,
        itemMin: 1,
        itemMax: 7,
        itemInteger: true,
        required: true,
        default: [1, 2, 3, 4, 5],
      },
    },
    check: function (p, ctx) {
      var iso = U.isoWeekday((ctx && ctx.now) || Date.now());
      return (p.weekdays || []).indexOf(iso) !== -1;
    },
    describe: function (p) {
      var nm = SpA.triggers ? SpA.triggers.WEEKDAY_NAMES : ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
      return (
        'weekday is ' +
        (p.weekdays || [])
          .slice()
          .sort()
          .map(function (d) {
            return nm[d];
          })
          .join(', ')
      );
    },
  });
  add({
    id: 'time.between',
    group: 'Time',
    name: 'Time of day',
    description: 'Checks the local time falls between two HH:MM values (overnight windows supported).',
    params: {
      from: { type: 'string', required: true, pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$', patternError: 'must be HH:MM' },
      to: { type: 'string', required: true, pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$', patternError: 'must be HH:MM' },
    },
    check: function (p, ctx) {
      var cur = U.timeStr((ctx && ctx.now) || Date.now());
      if (p.from <= p.to) return cur >= p.from && cur <= p.to;
      return cur >= p.from || cur <= p.to;
    },
    describe: function (p) {
      return 'time is between ' + p.from + ' and ' + p.to;
    },
  });
  add({
    id: 'context.active',
    group: 'Context',
    name: 'Active work context',
    description: 'Checks the active project, tag or Today context.',
    params: {
      type: { type: 'enum', values: ['any', 'PROJECT', 'TAG', 'TODAY'], default: 'any' },
      id: { type: 'string', maxLen: 200 },
    },
    check: function (p, ctx) {
      var wc = ctx && ctx.workContext;
      if (!wc) return false;
      var type = p.type || 'any';
      if (type !== 'any' && wc.type !== type) return false;
      if (p.id && wc.id !== p.id) return false;
      return true;
    },
    describe: function (p, lookups) {
      var type = p.type || 'any';
      if (type === 'any') return 'active context is set';
      if (type === 'TODAY') return 'active context is Today';
      var label = type === 'PROJECT' ? 'project' : 'tag';
      var lookup = type === 'PROJECT' ? lookups && lookups.projectTitle : lookups && lookups.tagTitle;
      var name = p.id ? ' "' + ((lookup && lookup(p.id)) || p.id) + '"' : '';
      return 'active context is a ' + label + name;
    },
  });
  add({
    id: 'counter.value',
    group: 'Global',
    name: 'Counter value',
    description: "Compares today's value of a simple counter.",
    params: {
      counterId: { type: 'string', required: true, maxLen: 200 },
      op: { type: 'enum', values: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'], default: 'gte' },
      value: { type: 'number', required: true, min: 0, integer: true },
    },
    check: async function (p, ctx) {
      if (!ctx || !ctx.api || typeof ctx.api.getCounter !== 'function') return false;
      var v = await ctx.api.getCounter(p.counterId);
      var cur = v === null || v === undefined ? 0 : v;
      return compare(p.op, cur, p.value);
    },
    describe: function (p) {
      return 'counter "' + p.counterId + '" is ' + opLabel(p.op) + ' ' + p.value;
    },
  });

  var byId = {};
  entries.forEach(function (e) {
    byId[e.id] = e;
  });

  async function evaluate(group, ctx) {
    var combinator = group && group.combinator === 'any' ? 'any' : 'all';
    var items = (group && group.items) || [];
    if (!items.length) return { ok: true, combinator: combinator, results: [], empty: true };
    var results = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var entry = byId[item && item.type];
      if (!entry) return { ok: false, error: 'Unknown condition: ' + String(item && item.type), results: results, combinator: combinator };
      try {
        var passed = !!(await entry.check(item.params || {}, ctx));
        var final = item.negate ? !passed : passed;
        results.push({ type: item.type, passed: passed, negate: !!item.negate, final: final });
      } catch (e) {
        return {
          ok: false,
          error: 'Condition ' + item.type + ' failed: ' + (e && e.message ? e.message : e),
          results: results,
          combinator: combinator,
        };
      }
    }
    var ok = combinator === 'any' ? results.some(function (r) { return r.final; }) : results.every(function (r) { return r.final; });
    return { ok: ok, combinator: combinator, results: results };
  }

  SpA.conditions = {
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
    evaluate: evaluate,
    checkRegex: checkRegex,
    textMatch: textMatch,
  };
})(SpA);
