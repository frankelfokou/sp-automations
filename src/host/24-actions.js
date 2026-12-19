(function (SpA) {
  'use strict';

  var U = SpA.util;
  var S = SpA.schema;
  var T = SpA.templates;

  var BULK_LIMIT = 200;
  var HHMM = '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  var DATE = '^\\d{4}-\\d{2}-\\d{2}$';

  var entries = [];
  function add(e) {
    entries.push(e);
  }

  function needTask(ctx, type) {
    var t = ctx && ctx.task;
    if (!t || !t.id) throw new Error('No task in context for action ' + type);
    return t;
  }
  function renderText(tpl, ctx) {
    return T.render(tpl, ctx && ctx.vars ? ctx.vars : {});
  }
  function renderRequired(tpl, ctx, label) {
    var r = renderText(tpl, ctx);
    if (!r.text || !r.text.trim()) throw new Error((label || 'template') + ' rendered empty');
    return r.text;
  }
  function displayName(id, lookup) {
    var v = lookup ? lookup(id) : null;
    return v || id;
  }

  async function findProject(api, ref) {
    var projects = await api.getAllProjects();
    var low = String(ref).toLowerCase();
    var p = projects.find(function (x) {
      return x.id === ref || String(x.title || '').toLowerCase() === low;
    });
    if (!p) throw new Error('Project not found: ' + ref);
    return p;
  }

  async function resolveTags(api, refs, createIfMissing) {
    var tags = await api.getAllTags();
    var out = [];
    for (var i = 0; i < (refs || []).length; i++) {
      var ref = refs[i];
      var low = String(ref).toLowerCase();
      var found = tags.find(function (t) {
        return t.id === ref || String(t.title || '').toLowerCase() === low;
      });
      if (!found) {
        if (createIfMissing) {
          var newId = await api.addTag({ title: ref });
          found = { id: newId, title: ref };
          tags.push(found);
        } else {
          throw new Error('Tag not found: ' + ref);
        }
      }
      if (out.indexOf(found.id) === -1) out.push(found.id);
    }
    return out;
  }

  async function resolveExistingTags(api, refs) {
    var tags = await api.getAllTags();
    var out = [];
    (refs || []).forEach(function (ref) {
      var low = String(ref).toLowerCase();
      var found = tags.find(function (t) {
        return t.id === ref || String(t.title || '').toLowerCase() === low;
      });
      if (found && out.indexOf(found.id) === -1) out.push(found.id);
    });
    return out;
  }

  function sameSet(a, b) {
    var x = U.uniq(a || []).slice().sort();
    var y = U.uniq(b || []).slice().sort();
    return JSON.stringify(x) === JSON.stringify(y);
  }
  function sameArray(a, b) {
    return JSON.stringify(a || []) === JSON.stringify(b || []);
  }
  function requireFolder(ctx, folderId) {
    var idx = ctx && ctx.folders;
    if (!idx) throw new Error('Folder data is not available');
    if (!idx.isKnownFolder(folderId)) throw new Error('Folder not found: ' + folderId);
    return idx;
  }
  function tasksInFolder(api, ctx, folderId, includeSubfolders) {
    var idx = requireFolder(ctx, folderId);
    var projectIds = idx.projectsInFolder(folderId, includeSubfolders !== false);
    return api.getTasks().then(function (tasks) {
      return (tasks || []).filter(function (t) {
        return t && projectIds.indexOf(t.projectId) !== -1;
      });
    });
  }

  // ---------------- Task actions ----------------
  add({
    id: 'task.addTags',
    group: 'Task',
    name: 'Add tags',
    description: 'Adds one or more tags to the task.',
    params: {
      tagIds: { type: 'string[]', minItems: 1, maxItems: 20, required: true },
      createIfMissing: { type: 'boolean', default: true },
    },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.addTags');
      var ids = await resolveTags(ctx.api, p.tagIds, p.createIfMissing !== false);
      var existing = Array.isArray(task.tagIds) ? task.tagIds.slice() : [];
      var missing = ids.filter(function (id) {
        return existing.indexOf(id) === -1;
      });
      if (!missing.length) return { outcome: 'noop', detail: 'Tags already present' };
      await ctx.api.updateTask(task.id, { tagIds: existing.concat(missing) });
      return { outcome: 'ok', detail: 'Added ' + missing.length + ' tag(s)' };
    },
    describe: function (p, lookups) {
      return 'add tags: ' + (p.tagIds || []).map(function (id) { return displayName(id, lookups && lookups.tagTitle); }).join(', ');
    },
  });

  add({
    id: 'task.removeTags',
    group: 'Task',
    name: 'Remove tags',
    description: 'Removes one or more tags from the task.',
    params: { tagIds: { type: 'string[]', minItems: 1, maxItems: 20, required: true } },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.removeTags');
      var ids = await resolveExistingTags(ctx.api, p.tagIds);
      var existing = Array.isArray(task.tagIds) ? task.tagIds : [];
      var next = existing.filter(function (id) {
        return ids.indexOf(id) === -1;
      });
      if (next.length === existing.length) return { outcome: 'noop', detail: 'Tags not present' };
      await ctx.api.updateTask(task.id, { tagIds: next });
      return { outcome: 'ok', detail: 'Removed ' + (existing.length - next.length) + ' tag(s)' };
    },
    describe: function (p, lookups) {
      return 'remove tags: ' + (p.tagIds || []).map(function (id) { return displayName(id, lookups && lookups.tagTitle); }).join(', ');
    },
  });

  add({
    id: 'task.setTags',
    group: 'Task',
    name: 'Set tags',
    description: 'Replaces all tags on the task with the given tags.',
    params: {
      tagIds: { type: 'string[]', minItems: 0, maxItems: 20, default: [] },
      createIfMissing: { type: 'boolean', default: false },
    },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.setTags');
      var ids = p.tagIds && p.tagIds.length ? await resolveTags(ctx.api, p.tagIds, p.createIfMissing === true) : [];
      var existing = Array.isArray(task.tagIds) ? task.tagIds : [];
      if (sameArray(existing, ids)) return { outcome: 'noop', detail: 'Tags unchanged' };
      await ctx.api.updateTask(task.id, { tagIds: ids.slice() });
      return { outcome: 'ok', detail: 'Tags set' };
    },
    describe: function (p, lookups) {
      var names = (p.tagIds || []).map(function (id) { return displayName(id, lookups && lookups.tagTitle); }).join(', ');
      return 'set tags to: ' + (names || '(none)');
    },
  });

  add({
    id: 'task.moveToProject',
    group: 'Task',
    name: 'Move to project',
    description: 'Moves the task to another project.',
    params: { projectId: { type: 'string', required: true, maxLen: 200 } },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.moveToProject');
      var project = await findProject(ctx.api, p.projectId);
      if (task.projectId === project.id) return { outcome: 'noop', detail: 'Already in project' };
      await ctx.api.updateTask(task.id, { projectId: project.id });
      return { outcome: 'ok', detail: 'Moved to ' + project.id };
    },
    describe: function (p, lookups) {
      return 'move task to project "' + displayName(p.projectId, lookups && lookups.projectTitle) + '"';
    },
  });

  add({
    id: 'task.moveToFolder',
    group: 'Task',
    name: 'Move to folder',
    description: 'Moves the task to a project inside a folder (optionally choosing a specific project).',
    params: {
      folderId: { type: 'string', required: true },
      projectId: { type: 'string', maxLen: 200 },
    },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.moveToFolder');
      var idx = requireFolder(ctx, p.folderId);
      var all = idx.projectsInFolder(p.folderId, true);
      if (!all.length) throw new Error('Folder has no projects: ' + p.folderId);
      var target = p.projectId || idx.projectsInFolder(p.folderId, false)[0] || all[0];
      if (all.indexOf(target) === -1) throw new Error('Project ' + target + ' is not in folder ' + p.folderId);
      if (task.projectId === target) return { outcome: 'noop', detail: 'Already in folder target' };
      await ctx.api.updateTask(task.id, { projectId: target });
      return { outcome: 'ok', detail: 'Moved to ' + target };
    },
    describe: function (p, lookups) {
      var fname = displayName(p.folderId, lookups && lookups.folderName);
      return 'move task to folder "' + fname + '"' + (p.projectId ? ' (project ' + displayName(p.projectId, lookups && lookups.projectTitle) + ')' : '');
    },
  });

  add({
    id: 'task.setTitle',
    group: 'Task',
    name: 'Set title',
    description: 'Sets the task title from a template.',
    params: { title: { type: 'string', required: true } },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.setTitle');
      var title = renderRequired(p.title, ctx, 'title');
      if (task.title === title) return { outcome: 'noop', detail: 'Title unchanged' };
      await ctx.api.updateTask(task.id, { title: title }, { isIgnoreShortSyntax: true });
      return { outcome: 'ok', detail: 'Title set' };
    },
    describe: function (p) {
      return 'set title to "' + p.title + '"';
    },
  });

  add({
    id: 'task.setNotes',
    group: 'Task',
    name: 'Set notes',
    description: 'Replaces, appends or prepends the task notes using a template.',
    params: {
      mode: { type: 'enum', values: ['set', 'append', 'prepend'], default: 'set' },
      text: { type: 'string', default: '' },
    },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.setNotes');
      var text = renderText(p.text || '', ctx).text;
      var current = task.notes || '';
      var next = text;
      if (p.mode === 'append') next = current && text ? current + '\n' + text : current + text;
      else if (p.mode === 'prepend') next = current && text ? text + '\n' + current : text + current;
      if (next === current) return { outcome: 'noop', detail: 'Notes unchanged' };
      await ctx.api.updateTask(task.id, { notes: next });
      return { outcome: 'ok', detail: 'Notes updated' };
    },
    describe: function (p) {
      var modeText = p.mode === 'append' ? 'append to notes' : p.mode === 'prepend' ? 'prepend to notes' : 'set notes to';
      return modeText + ' "' + (p.text || '') + '"';
    },
  });

  add({
    id: 'task.setDueDay',
    group: 'Task',
    name: 'Set due date',
    description: 'Sets, moves or clears the task due date.',
    params: {
      mode: { type: 'enum', values: ['today', 'tomorrow', 'inDays', 'date', 'clear'], default: 'today' },
      days: { type: 'number', integer: true, min: 0, max: 365, default: 1 },
      date: { type: 'string', pattern: DATE, patternError: 'must be YYYY-MM-DD' },
    },
    customValidate: function (p) {
      var errs = [];
      if (p.mode === 'date') {
        if (!p.date) errs.push('date is required when mode is "date"');
        else if (!U.parseDateStr(p.date)) errs.push('date is not a valid calendar date');
      }
      return errs;
    },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.setDueDay');
      var today = ctx.todayStr || U.dateStr(ctx.now || Date.now());
      var target = null;
      if (p.mode === 'today') target = today;
      else if (p.mode === 'tomorrow') target = U.addDays(today, 1);
      else if (p.mode === 'inDays') target = U.addDays(today, p.days || 0);
      else if (p.mode === 'date') {
        if (!U.parseDateStr(p.date)) throw new Error('Invalid date: ' + p.date);
        target = p.date;
      }
      var current = task.dueDay || null;
      if (current === target) return { outcome: 'noop', detail: 'Due date unchanged' };
      await ctx.api.updateTask(task.id, { dueDay: target });
      return { outcome: 'ok', detail: 'Due date set to ' + (target || 'none') };
    },
    describe: function (p) {
      if (p.mode === 'clear') return 'clear due date';
      if (p.mode === 'today') return 'set due date to today';
      if (p.mode === 'tomorrow') return 'set due date to tomorrow';
      if (p.mode === 'inDays') return 'set due date in ' + (p.days || 0) + ' day(s)';
      return 'set due date to ' + p.date;
    },
  });

  add({
    id: 'task.setTimeEstimate',
    group: 'Task',
    name: 'Set time estimate',
    description: 'Sets or adds the task time estimate in minutes.',
    params: {
      mode: { type: 'enum', values: ['set', 'add'], default: 'set' },
      minutes: { type: 'number', integer: true, min: 0, max: 100000, required: true, default: 15 },
    },
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.setTimeEstimate');
      var ms = p.minutes * 60000;
      var next = p.mode === 'add' ? (task.timeEstimate || 0) + ms : ms;
      if ((task.timeEstimate || 0) === next) return { outcome: 'noop', detail: 'Estimate unchanged' };
      await ctx.api.updateTask(task.id, { timeEstimate: next });
      return { outcome: 'ok', detail: 'Estimate set' };
    },
    describe: function (p) {
      return (p.mode === 'add' ? 'add ' : 'set ') + p.minutes + ' min to estimate';
    },
  });

  add({
    id: 'task.markDone',
    group: 'Task',
    name: 'Mark done',
    description: 'Marks the task as done.',
    params: {},
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.markDone');
      if (task.isDone === true) return { outcome: 'noop', detail: 'Already done' };
      await ctx.api.updateTask(task.id, { isDone: true });
      return { outcome: 'ok', detail: 'Marked done' };
    },
    describe: function () {
      return 'mark task done';
    },
  });

  add({
    id: 'task.reopen',
    group: 'Task',
    name: 'Reopen',
    description: 'Sets the task back to not done.',
    params: {},
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.reopen');
      if (task.isDone !== true) return { outcome: 'noop', detail: 'Task already open' };
      await ctx.api.updateTask(task.id, { isDone: false });
      return { outcome: 'ok', detail: 'Reopened' };
    },
    describe: function () {
      return 'reopen task';
    },
  });

  add({
    id: 'task.delete',
    group: 'Task',
    name: 'Delete task',
    description: 'Deletes the task permanently. This action is irreversible.',
    params: {},
    taskRequired: true,
    irreversible: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.delete');
      await ctx.api.deleteTask(task.id);
      return { outcome: 'ok', detail: 'Task deleted' };
    },
    describe: function () {
      return 'delete task';
    },
  });

  add({
    id: 'task.create',
    group: 'Task',
    name: 'Create task',
    description: 'Creates a new task from templates.',
    params: {
      title: { type: 'string', required: true },
      projectId: { type: 'string', maxLen: 200 },
      tagIds: { type: 'string[]', minItems: 0, maxItems: 20, default: [] },
      notes: { type: 'string', maxLen: 200, default: '' },
      dueDay: { type: 'string', pattern: DATE, patternError: 'must be YYYY-MM-DD' },
      parentId: { type: 'enum', values: ['none', 'triggering'], default: 'none' },
    },
    customValidate: function (p) {
      var errs = [];
      if (p.dueDay && !U.parseDateStr(p.dueDay)) errs.push('dueDay is not a valid calendar date');
      return errs;
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var title = renderRequired(p.title, ctx, 'title');
      var data = { title: title, isIgnoreShortSyntax: true };
      if (p.notes) data.notes = renderText(p.notes, ctx).text;
      if (p.projectId) data.projectId = (await findProject(ctx.api, p.projectId)).id;
      else if (ctx.task && ctx.task.projectId) data.projectId = ctx.task.projectId;
      if (p.tagIds && p.tagIds.length) data.tagIds = await resolveTags(ctx.api, p.tagIds, true);
      if (p.dueDay) data.dueDay = p.dueDay;
      if (p.parentId === 'triggering') {
        if (!ctx.task) throw new Error('Triggering task is required for subtask creation');
        data.parentId = ctx.task.id;
      }
      var id = await ctx.api.addTask(data);
      return { outcome: 'ok', detail: 'Created task ' + id, createdTaskId: id };
    },
    describe: function (p) {
      return 'create task "' + p.title + '"' + (p.projectId ? ' in project ' + p.projectId : '');
    },
  });

  add({
    id: 'task.startTracking',
    group: 'Task',
    name: 'Start time tracking',
    description: 'Starts the timer on the task.',
    params: {},
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.startTracking');
      if (typeof ctx.api.startTracking !== 'function') throw new Error('startTracking is not available');
      await ctx.api.startTracking(task.id);
      return { outcome: 'ok', detail: 'Tracking started' };
    },
    describe: function () {
      return 'start time tracking';
    },
  });

  add({
    id: 'task.stopTracking',
    group: 'Task',
    name: 'Stop time tracking',
    description: 'Stops the running timer.',
    params: {},
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      if (typeof ctx.api.stopTracking !== 'function') throw new Error('stopTracking is not available');
      await ctx.api.stopTracking();
      return { outcome: 'ok', detail: 'Tracking stopped' };
    },
    describe: function () {
      return 'stop time tracking';
    },
  });

  add({
    id: 'task.select',
    group: 'Task',
    name: 'Select task',
    description: 'Opens the task detail panel for the task.',
    params: {},
    taskRequired: true,
    execute: async function (p, ctx) {
      var task = needTask(ctx, 'task.select');
      await ctx.api.selectTask(task.id);
      return { outcome: 'ok', detail: 'Task selected' };
    },
    describe: function () {
      return 'select task';
    },
  });

  // ---------------- Folder bulk actions ----------------
  add({
    id: 'folder.applyTagToActiveTasks',
    group: 'Folders',
    name: 'Tag active tasks in folder',
    description: 'Adds tags to active tasks in a folder; idempotent and capped at 200 tasks per run.',
    params: {
      folderId: { type: 'string', required: true },
      includeSubfolders: { type: 'boolean', default: true },
      tagIds: { type: 'string[]', minItems: 1, maxItems: 20, required: true },
      createIfMissing: { type: 'boolean', default: true },
    },
    taskRequired: false,
    taskOptional: true,
    preview: async function (p, ctx) {
      var idx = requireFolder(ctx, p.folderId);
      var ids = await resolveTags(ctx.api, p.tagIds, p.createIfMissing !== false);
      var tasks = await tasksInFolder(ctx.api, ctx, p.folderId, p.includeSubfolders);
      var eligible = tasks.filter(function (t) {
        var tags = Array.isArray(t.tagIds) ? t.tagIds : [];
        return ids.some(function (id) { return tags.indexOf(id) === -1; });
      });
      return { detail: eligible.length + ' task(s) would be updated', eligible: eligible.length, partial: eligible.length > BULK_LIMIT, remaining: Math.max(0, eligible.length - BULK_LIMIT) };
    },
    execute: async function (p, ctx) {
      var idx = requireFolder(ctx, p.folderId);
      var tagIds = await resolveTags(ctx.api, p.tagIds, p.createIfMissing !== false);
      var tasks = await tasksInFolder(ctx.api, ctx, p.folderId, p.includeSubfolders);
      var eligible = tasks.filter(function (t) {
        var tags = Array.isArray(t.tagIds) ? t.tagIds : [];
        return tagIds.some(function (id) { return tags.indexOf(id) === -1; });
      });
      if (!eligible.length) return { outcome: 'noop', detail: 'No matching tasks need tags' };
      var batch = eligible.slice(0, BULK_LIMIT);
      for (var i = 0; i < batch.length; i++) {
        var t = batch[i];
        var existing = Array.isArray(t.tagIds) ? t.tagIds.slice() : [];
        var missing = tagIds.filter(function (id) { return existing.indexOf(id) === -1; });
        await ctx.api.updateTask(t.id, { tagIds: existing.concat(missing) });
      }
      var remaining = eligible.length - batch.length;
      return {
        outcome: 'ok',
        detail: 'Tagged ' + batch.length + ' task(s)' + (remaining ? ', ' + remaining + ' remaining' : ''),
        partial: remaining > 0,
        remaining: remaining,
      };
    },
    describe: function (p, lookups) {
      return (
        'add tags (' + (p.tagIds || []).map(function (id) { return displayName(id, lookups && lookups.tagTitle); }).join(', ') +
        ') to active tasks in folder "' + displayName(p.folderId, lookups && lookups.folderName) + '"' +
        (p.includeSubfolders !== false ? ' (including subfolders)' : '')
      );
    },
  });

  add({
    id: 'folder.moveTasksToProject',
    group: 'Folders',
    name: 'Move tasks in folder to project',
    description: 'Moves active tasks in a folder to a project; capped at 200 tasks per run.',
    params: {
      folderId: { type: 'string', required: true },
      includeSubfolders: { type: 'boolean', default: true },
      projectId: { type: 'string', required: true, maxLen: 200 },
    },
    taskRequired: false,
    taskOptional: true,
    preview: async function (p, ctx) {
      requireFolder(ctx, p.folderId);
      var target = await findProject(ctx.api, p.projectId);
      var tasks = await tasksInFolder(ctx.api, ctx, p.folderId, p.includeSubfolders);
      var eligible = tasks.filter(function (t) { return t.projectId !== target.id; });
      return { detail: eligible.length + ' task(s) would be moved', eligible: eligible.length, partial: eligible.length > BULK_LIMIT, remaining: Math.max(0, eligible.length - BULK_LIMIT) };
    },
    execute: async function (p, ctx) {
      requireFolder(ctx, p.folderId);
      var target = await findProject(ctx.api, p.projectId);
      var tasks = await tasksInFolder(ctx.api, ctx, p.folderId, p.includeSubfolders);
      var eligible = tasks.filter(function (t) { return t.projectId !== target.id; });
      if (!eligible.length) return { outcome: 'noop', detail: 'No tasks to move' };
      var batch = eligible.slice(0, BULK_LIMIT);
      for (var i = 0; i < batch.length; i++) {
        await ctx.api.updateTask(batch[i].id, { projectId: target.id });
      }
      var remaining = eligible.length - batch.length;
      return {
        outcome: 'ok',
        detail: 'Moved ' + batch.length + ' task(s)' + (remaining ? ', ' + remaining + ' remaining' : ''),
        partial: remaining > 0,
        remaining: remaining,
      };
    },
    describe: function (p, lookups) {
      return (
        'move active tasks in folder "' + displayName(p.folderId, lookups && lookups.folderName) + '"' +
        (p.includeSubfolders !== false ? ' (including subfolders)' : '') +
        ' to project "' + displayName(p.projectId, lookups && lookups.projectTitle) + '"'
      );
    },
  });

  add({
    id: 'tag.rename',
    group: 'Tag',
    name: 'Rename tag',
    description: 'Renames an existing tag.',
    params: {
      tag: { type: 'string', required: true, maxLen: 200 },
      newTitle: { type: 'string', required: true },
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var tags = await ctx.api.getAllTags();
      var low = String(p.tag).toLowerCase();
      var tag = tags.find(function (t) {
        return t.id === p.tag || String(t.title || '').toLowerCase() === low;
      });
      if (!tag) throw new Error('Tag not found: ' + p.tag);
      var next = renderRequired(p.newTitle, ctx, 'newTitle').trim();
      if (tag.title === next) return { outcome: 'noop', detail: 'Tag title unchanged' };
      await ctx.api.updateTag(tag.id, { title: next });
      return { outcome: 'ok', detail: 'Tag renamed to ' + next };
    },
    describe: function (p) {
      return 'rename tag "' + p.tag + '" to "' + p.newTitle + '"';
    },
  });

  // ---------------- Project actions ----------------
  add({
    id: 'project.create',
    group: 'Project',
    name: 'Create project',
    description: 'Creates a new project.',
    params: { title: { type: 'string', required: true } },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var title = renderRequired(p.title, ctx, 'title').trim();
      var id = await ctx.api.addProject({ title: title });
      return { outcome: 'ok', detail: 'Created project ' + id, createdProjectId: id };
    },
    describe: function (p) {
      return 'create project "' + p.title + '"';
    },
  });
  add({
    id: 'project.open',
    group: 'Project',
    name: 'Open project',
    description: 'Navigates to a project view.',
    params: { projectId: { type: 'string', required: true, maxLen: 200 } },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var project = await findProject(ctx.api, p.projectId);
      if (typeof ctx.api.openProject !== 'function') throw new Error('openProject is not available');
      await ctx.api.openProject(project.id);
      return { outcome: 'ok', detail: 'Opened project ' + project.id };
    },
    describe: function (p, lookups) {
      return 'open project "' + displayName(p.projectId, lookups && lookups.projectTitle) + '"';
    },
  });
  add({
    id: 'project.archive',
    group: 'Project',
    name: 'Archive project',
    description: 'Marks a project as archived.',
    params: { projectId: { type: 'string', required: true, maxLen: 200 } },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var project = await findProject(ctx.api, p.projectId);
      if (project.isArchived === true) return { outcome: 'noop', detail: 'Already archived' };
      await ctx.api.updateProject(project.id, { isArchived: true });
      return { outcome: 'ok', detail: 'Project archived' };
    },
    describe: function (p, lookups) {
      return 'archive project "' + displayName(p.projectId, lookups && lookups.projectTitle) + '"';
    },
  });

  // ---------------- Counter actions ----------------
  add({
    id: 'counter.increment',
    group: 'Counters',
    name: 'Increment counter',
    description: 'Adds a value to a simple counter (creates it if missing).',
    params: {
      counterId: { type: 'string', required: true, maxLen: 200, pattern: '^[A-Za-z0-9_-]+$', patternError: 'must be alphanumeric with hyphens or underscores' },
      by: { type: 'number', integer: true, min: 1, max: 100000, default: 1 },
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var by = p.by || 1;
      var val = await ctx.api.incrementCounter(p.counterId, by);
      return { outcome: 'ok', detail: 'Counter ' + p.counterId + ' = ' + val };
    },
    describe: function (p) {
      return 'increment counter "' + p.counterId + '" by ' + (p.by || 1);
    },
  });
  add({
    id: 'counter.decrement',
    group: 'Counters',
    name: 'Decrement counter',
    description: 'Subtracts a value from a simple counter, never below zero.',
    params: {
      counterId: { type: 'string', required: true, maxLen: 200, pattern: '^[A-Za-z0-9_-]+$', patternError: 'must be alphanumeric with hyphens or underscores' },
      by: { type: 'number', integer: true, min: 1, max: 100000, default: 1 },
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var cur = await ctx.api.getCounter(p.counterId);
      if (cur === null || cur === undefined || cur <= 0) return { outcome: 'noop', detail: 'Counter is already 0' };
      var val = await ctx.api.decrementCounter(p.counterId, p.by || 1);
      return { outcome: 'ok', detail: 'Counter ' + p.counterId + ' = ' + val };
    },
    describe: function (p) {
      return 'decrement counter "' + p.counterId + '" by ' + (p.by || 1);
    },
  });
  add({
    id: 'counter.set',
    group: 'Counters',
    name: 'Set counter',
    description: "Sets today's value of a simple counter.",
    params: {
      counterId: { type: 'string', required: true, maxLen: 200, pattern: '^[A-Za-z0-9_-]+$', patternError: 'must be alphanumeric with hyphens or underscores' },
      value: { type: 'number', integer: true, min: 0, max: 1000000, required: true },
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var cur = await ctx.api.getCounter(p.counterId);
      var current = cur === null || cur === undefined ? 0 : cur;
      if (current === p.value && cur !== null) return { outcome: 'noop', detail: 'Counter unchanged' };
      await ctx.api.setCounter(p.counterId, p.value);
      return { outcome: 'ok', detail: 'Counter ' + p.counterId + ' = ' + p.value };
    },
    describe: function (p) {
      return 'set counter "' + p.counterId + '" to ' + p.value;
    },
  });

  // ---------------- UI actions ----------------
  add({
    id: 'ui.snack',
    group: 'UI',
    name: 'Show snack message',
    description: 'Shows a short message inside the app.',
    params: {
      message: { type: 'string', required: true },
      snackType: { type: 'enum', values: ['SUCCESS', 'INFO', 'WARNING', 'ERROR'], default: 'SUCCESS' },
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var text = renderText(p.message, ctx).text;
      ctx.api.showSnack({ msg: text, type: p.snackType || 'SUCCESS' });
      return { outcome: 'ok', detail: 'Snack shown' };
    },
    describe: function (p) {
      return 'show message "' + p.message + '"';
    },
  });
  add({
    id: 'ui.notify',
    group: 'UI',
    name: 'Send notification',
    description: 'Shows a system notification.',
    params: {
      title: { type: 'string', required: true },
      body: { type: 'string', default: '' },
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      await ctx.api.notify({ title: renderText(p.title, ctx).text, body: renderText(p.body || '', ctx).text });
      return { outcome: 'ok', detail: 'Notification sent' };
    },
    describe: function (p) {
      return 'send notification "' + p.title + '"';
    },
  });
  add({
    id: 'ui.dialog',
    group: 'UI',
    name: 'Show dialog',
    description: 'Opens a plain text dialog inside the app.',
    params: {
      title: { type: 'string', default: 'Sp-Automations' },
      message: { type: 'string', required: true },
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var text = renderText(p.message, ctx).text;
      await ctx.api.openDialog({
        title: renderText(p.title || 'Sp-Automations', ctx).text,
        htmlContent: '<p>' + U.escapeHtml(text) + '</p>',
      });
      return { outcome: 'ok', detail: 'Dialog shown' };
    },
    describe: function (p) {
      return 'show dialog "' + p.title + '": ' + p.message;
    },
  });
  add({
    id: 'ui.openProject',
    group: 'UI',
    name: 'Open project',
    description: 'Navigates to a project view.',
    params: { projectId: { type: 'string', required: true, maxLen: 200 } },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var project = await findProject(ctx.api, p.projectId);
      if (typeof ctx.api.openProject !== 'function') throw new Error('openProject is not available');
      await ctx.api.openProject(project.id);
      return { outcome: 'ok', detail: 'Opened project ' + project.id };
    },
    describe: function (p, lookups) {
      return 'open project "' + displayName(p.projectId, lookups && lookups.projectTitle) + '"';
    },
  });

  add({
    id: 'focus.overlay',
    group: 'UI',
    name: 'Toggle focus overlay',
    description: 'Shows or hides the app focus overlay.',
    params: { visible: { type: 'boolean', default: true } },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var visible = p.visible !== false;
      if (typeof ctx.api.dispatchAction !== 'function') throw new Error('dispatchAction is not available');
      ctx.api.dispatchAction({ type: visible ? '[FocusMode] Show Overlay' : '[FocusMode] Hide Overlay' });
      return { outcome: 'ok', detail: visible ? 'Overlay shown' : 'Overlay hidden' };
    },
    describe: function (p) {
      return (p.visible !== false ? 'show' : 'hide') + ' focus overlay';
    },
  });

  add({
    id: 'context.setActive',
    group: 'Context',
    name: 'Switch active context',
    description: 'Switches the active project or tag (or Today).',
    params: {
      type: { type: 'enum', values: ['PROJECT', 'TAG', 'TODAY'], default: 'TODAY' },
      id: { type: 'string', maxLen: 200 },
    },
    customValidate: function (p) {
      if (p.type !== 'TODAY' && !p.id) return ['id is required for PROJECT/TAG'];
      return [];
    },
    taskRequired: false,
    taskOptional: true,
    execute: async function (p, ctx) {
      var activeType = p.type === 'TODAY' ? 'TAG' : p.type || 'TAG';
      var activeId = p.type === 'TODAY' ? 'TODAY' : p.id;
      if (typeof ctx.api.dispatchAction !== 'function') throw new Error('dispatchAction is not available');
      ctx.api.dispatchAction({ type: '[WorkContext] Set Active Work Context', activeId: activeId, activeType: activeType });
      return { outcome: 'ok', detail: 'Active context set to ' + activeId };
    },
    describe: function (p, lookups) {
      if (p.type === 'TODAY') return 'switch active context to Today';
      if (p.type === 'PROJECT') return 'switch active project to "' + displayName(p.id, lookups && lookups.projectTitle) + '"';
      return 'switch active tag to "' + displayName(p.id, lookups && lookups.tagTitle) + '"';
    },
  });

  var byId = {};
  entries.forEach(function (e) {
    byId[e.id] = e;
  });

  async function execute(action, ctx, opts) {
    var entry = byId[action && action.type];
    if (!entry) throw new Error('Unknown action: ' + String(action && action.type));
    var params = action.params || {};
    if (entry.taskRequired && (!ctx || !ctx.task || !ctx.task.id)) {
      return { outcome: 'error', detail: 'No task in context for action ' + entry.id, error: true };
    }
    if (ctx && ctx.task && ctx.api && typeof ctx.api.getTasks === 'function') {
      var freshList = await ctx.api.getTasks();
      var freshTask = (freshList || []).find(function (t) {
        return t && t.id === ctx.task.id;
      });
      if (freshTask) {
        ctx.task = freshTask;
        if (ctx.vars) ctx.vars.task = Object.assign({}, ctx.vars.task || {}, freshTask);
      }
    }
    if (opts && opts.preview) {
      if (typeof entry.preview === 'function') {
        var pv = await entry.preview(params, ctx || {});
        return Object.assign({ outcome: 'dry', detail: pv.detail, partial: pv.partial, remaining: pv.remaining, eligible: pv.eligible }, pv);
      }
      return { outcome: 'dry', detail: 'Dry run: ' + describeAction(entry, params, ctx && ctx.lookups) };
    }
    try {
      var res = await entry.execute(params, ctx || {});
      if (!res || !res.outcome) res = { outcome: 'ok' };
      res.type = entry.id;
      return res;
    } catch (e) {
      throw e;
    }
  }

  function describeAction(entry, params, lookups) {
    try {
      return entry.describe ? entry.describe(params || {}, lookups || {}) : entry.name;
    } catch (e) {
      return entry.name;
    }
  }

  SpA.actions = {
    BULK_LIMIT: BULK_LIMIT,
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
    execute: execute,
    describe: function (action, lookups) {
      var entry = byId[action && action.type];
      if (!entry) return String(action && action.type);
      return describeAction(entry, action.params || {}, lookups);
    },
  };
})(SpA);
