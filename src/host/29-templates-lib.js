(function (SpA) {
  'use strict';

  var S = SpA.schema;
  var U = SpA.util;

  function findFolderByName(index, name) {
    if (!index) throw new Error('Folders are not available');
    var found = index.folders().find(function (f) {
      return String(f.name).toLowerCase() === String(name).toLowerCase();
    });
    if (!found) throw new Error('Folder not found: "' + name + '"');
    return found.id;
  }

  function step(step, fn) {
    try {
      return fn();
    } catch (e) {
      throw new Error(step + ': ' + (e && e.message ? e.message : e));
    }
  }

  var TEMPLATES = [
    {
      id: 'tag-lavoro-folder',
      name: 'Tag tasks in the Lavoro folder',
      description: 'When a task is created in folder Lavoro (including subfolders), add the tag lavoro.',
      build: function (ctx) {
        var folderId = step('Lavoro folder', function () { return findFolderByName(ctx.folders, 'Lavoro'); });
        return {
          name: 'Tag tasks in the Lavoro folder',
          trigger: { type: 'folder.taskCreated', params: { folderId: folderId, includeSubfolders: true } },
          conditions: { combinator: 'all', items: [] },
          actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }],
        };
      },
    },
    {
      id: 'completion-counter',
      name: 'On completion → counter',
      description: 'When a task is completed, increment the counter completati-oggi.',
      build: function () {
        return {
          name: 'On completion → counter',
          trigger: { type: 'task.completed', params: { scope: 'any' } },
          conditions: { combinator: 'all', items: [] },
          actions: [{ type: 'counter.increment', params: { counterId: 'completati-oggi', by: 1 } }],
        };
      },
    },
    {
      id: 'completed-in-lavoro-notify',
      name: 'Completed in Lavoro → notify',
      description: 'When a task in folder Lavoro is completed, send a notification.',
      build: function (ctx) {
        var folderId = step('Lavoro folder', function () { return findFolderByName(ctx.folders, 'Lavoro'); });
        return {
          name: 'Completed in Lavoro → notify',
          trigger: { type: 'task.completed', params: { scope: 'any' } },
          conditions: {
            combinator: 'all',
            items: [{ type: 'task.folder', params: { folderId: folderId, includeSubfolders: true }, negate: false }],
          },
          actions: [
            { type: 'ui.notify', params: { title: 'Task completed', body: '{{task.title}}' } },
          ],
        };
      },
    },
    {
      id: 'keyword-move-folder',
      name: 'Keyword → move to folder',
      description: 'When the task title contains [P], move it to folder Projects.',
      build: function (ctx) {
        var folderId = step('Projects folder', function () { return findFolderByName(ctx.folders, 'Projects'); });
        return {
          name: 'Keyword → move to folder',
          trigger: { type: 'task.updated', params: { fields: ['title'] } },
          conditions: {
            combinator: 'all',
            items: [{ type: 'task.title', params: { match: 'contains', value: '[P]' }, negate: false }],
          },
          actions: [{ type: 'task.moveToFolder', params: { folderId: folderId } }],
        };
      },
    },
    {
      id: 'lavoro-backfill',
      name: 'Lavoro backfill (manual)',
      description: 'Manual run: add the tag lavoro to active tasks in folder Lavoro (including subfolders).',
      build: function (ctx) {
        var folderId = step('Lavoro folder', function () { return findFolderByName(ctx.folders, 'Lavoro'); });
        return {
          name: 'Lavoro backfill (manual)',
          trigger: { type: 'manual.run', params: {} },
          conditions: { combinator: 'all', items: [] },
          actions: [
            {
              type: 'folder.applyTagToActiveTasks',
              params: { folderId: folderId, includeSubfolders: true, tagIds: ['lavoro'], createIfMissing: true },
            },
          ],
        };
      },
    },
    {
      id: 'friday-reminder',
      name: 'Friday reminder',
      description: 'Every Friday at 17:00 show a snack reminding to plan next week.',
      build: function () {
        return {
          name: 'Friday reminder',
          trigger: { type: 'time.daily', params: { time: '17:00', weekdays: [5] } },
          conditions: { combinator: 'all', items: [] },
          actions: [{ type: 'ui.snack', params: { message: 'Plan next week', snackType: 'INFO' } }],
        };
      },
    },
    {
      id: 'context-switch-snack',
      name: 'Context switch → snack',
      description: 'When the active work context changes, show a snack with the context name.',
      build: function () {
        return {
          name: 'Context switch → snack',
          trigger: { type: 'workcontext.changed', params: { to: 'any' } },
          conditions: { combinator: 'all', items: [] },
          actions: [
            { type: 'ui.snack', params: { message: 'Context: {{project.title}}', snackType: 'INFO' } },
          ],
        };
      },
    },
  ];

  function list() {
    return TEMPLATES.map(function (t) {
      return { id: t.id, name: t.name, description: t.description };
    });
  }

  function get(id) {
    return TEMPLATES.find(function (t) { return t.id === id; }) || null;
  }

  function instantiate(id, ctx) {
    var tpl = get(id);
    if (!tpl) throw new Error('Template not found: ' + id);
    var built = tpl.build(ctx || {});
    var now = (ctx && ctx.now) || Date.now();
    return S.newRule(now, Object.assign({ id: U.newId('r') }, built));
  }

  SpA.templateLib = {
    list: list,
    get: get,
    instantiate: instantiate,
  };
})(SpA);
