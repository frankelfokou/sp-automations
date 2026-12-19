(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});

  // Catalog is a pure-data mirror of the host registries (ids, groups, labels,
  // params descriptors). unit/presenter.test.js asserts it matches the host
  // registries entry by entry, so the two can never drift silently.
  var CATALOG = {"triggers":[{"id":"task.created","group":"Task","name":"Task created","description":"Fires when a task or subtask is created.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"scope":{"type":"enum","values":["any","root","subtask"],"default":"any"}}},{"id":"task.completed","group":"Task","name":"Task completed","description":"Fires when a task or subtask is marked done.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"scope":{"type":"enum","values":["any","root","subtask"],"default":"any"}}},{"id":"task.reopened","group":"Task","name":"Task reopened","description":"Fires when a completed task is marked not done.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.updated","group":"Task","name":"Task updated","description":"Fires when a task changes; optionally filter by changed field.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"fields":{"type":"string[]","itemValues":["title","notes","projectId","tagIds","dueDay","timeEstimate","isDone","parentId","any"],"minItems":1,"default":["any"]}}},{"id":"task.deleted","group":"Task","name":"Task deleted","description":"Fires when a task is deleted (uses the last known snapshot).","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.tagAdded","group":"Task","name":"Tag added to task","description":"Fires when one or more tags are added to a task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"tagIds":{"type":"string[]","minItems":0,"maxItems":50,"default":[]}}},{"id":"task.tagRemoved","group":"Task","name":"Tag removed from task","description":"Fires when one or more tags are removed from a task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"tagIds":{"type":"string[]","minItems":0,"maxItems":50,"default":[]}}},{"id":"task.movedToProject","group":"Task","name":"Task moved to project","description":"Fires when a task is moved to another project.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"projectId":{"type":"string","maxLen":200}}},{"id":"task.movedToFolder","group":"Task","name":"Task moved into folder","description":"Fires when a task is moved into a project inside a folder.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"folderId":{"type":"string","required":true},"includeSubfolders":{"type":"boolean","default":true}}},{"id":"task.scheduled","group":"Task","name":"Task scheduled","description":"Fires when a due date is set or changed on a task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.unscheduled","group":"Task","name":"Task unscheduled","description":"Fires when the due date is cleared from a task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.trackingStarted","group":"Task","name":"Task tracking started","description":"Fires when time tracking starts on a task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.trackingStopped","group":"Task","name":"Task tracking stopped","description":"Fires when time tracking stops on a task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"subtask.created","group":"Task","name":"Subtask created","description":"Fires when a subtask is created under a task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"folder.taskCreated","group":"Folders & projects","name":"Task created in folder","description":"Fires when a task is created in any project of a folder.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"folderId":{"type":"string","required":true},"includeSubfolders":{"type":"boolean","default":true}}},{"id":"folder.taskUpdated","group":"Folders & projects","name":"Task updated in folder","description":"Fires when a task in any project of a folder changes.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"folderId":{"type":"string","required":true},"includeSubfolders":{"type":"boolean","default":true}}},{"id":"project.updated","group":"Folders & projects","name":"Project updated","description":"Fires when project fields change (title, archived or menu visibility).","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"projectId":{"type":"string","maxLen":200}}},{"id":"time.daily","group":"Time","name":"Daily schedule","description":"Fires at a time of day on selected weekdays while the app is open.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"time":{"type":"string","required":true,"pattern":"^([01][0-9]|2[0-3]):[0-5][0-9]$","patternError":"must be HH:MM (24h)","default":"09:00"},"weekdays":{"type":"number[]","minItems":1,"maxItems":7,"itemMin":1,"itemMax":7,"itemInteger":true,"default":[1,2,3,4,5,6,7]}}},{"id":"time.interval","group":"Time","name":"Repeating interval","description":"Fires every N minutes while the app is open.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"everyMinutes":{"type":"number","integer":true,"min":1,"max":1440,"required":true,"default":15}}},{"id":"day.changed","group":"Time","name":"Day changed","description":"Fires when the logical day rolls over.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{}},{"id":"day.finished","group":"Time","name":"Day finished","description":"Fires when the Finish Day action runs.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{}},{"id":"workcontext.changed","group":"Context","name":"Active context changed","description":"Fires when the active project, tag or Today view changes.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"to":{"type":"enum","values":["any","PROJECT","TAG","TODAY"],"default":"any"},"contextId":{"type":"string","maxLen":200}}},{"id":"manual.run","group":"Manual","name":"Manual run","description":"Runs only when you choose Run now or Dry run.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{}},{"id":"shortcut.run","group":"Manual","name":"Keyboard shortcut","description":"Fires when the shortcut assigned in app settings is pressed; acts on the focused task.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{}}],"conditions":[{"id":"task.title","group":"Task","name":"Task title","description":"Checks the task title text.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"match":{"type":"enum","values":["contains","startsWith","endsWith","equals","regex"],"default":"contains"},"value":{"type":"string","required":true}}},{"id":"task.notes","group":"Task","name":"Task notes","description":"Checks the task notes text.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"match":{"type":"enum","values":["contains","regex"],"default":"contains"},"value":{"type":"string","required":true}}},{"id":"task.project","group":"Task","name":"Task project","description":"Checks the task project.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"op":{"type":"enum","values":["is","isNot","in"],"default":"is"},"projectIds":{"type":"string[]","minItems":1,"maxItems":50,"required":true}}},{"id":"task.folder","group":"Task","name":"Task folder","description":"Checks that the task is in a project inside a folder.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"folderId":{"type":"string","required":true},"includeSubfolders":{"type":"boolean","default":true}}},{"id":"task.tags","group":"Task","name":"Task tags","description":"Checks tags on the task.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"match":{"type":"enum","values":["hasAll","hasAny","hasNone"],"default":"hasAny"},"tagIds":{"type":"string[]","minItems":0,"maxItems":50,"default":[]}}},{"id":"task.timeEstimate","group":"Task","name":"Task time estimate","description":"Compares the task time estimate (ms) with a value.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"op":{"type":"enum","values":["lt","lte","eq","gte","gt"],"default":"gte"},"ms":{"type":"number","integer":true,"min":0,"required":true,"max":1000000000000}}},{"id":"task.timeSpent","group":"Task","name":"Task time spent","description":"Compares the task time spent (ms) with a value.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"op":{"type":"enum","values":["lt","lte","eq","gte","gt"],"default":"gte"},"ms":{"type":"number","integer":true,"min":0,"required":true,"max":1000000000000}}},{"id":"task.dueDay","group":"Task","name":"Task due date","description":"Checks the task due date relative to today.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"op":{"type":"enum","values":["today","tomorrow","withinDays","overdue","empty","notEmpty","before","after"],"default":"today"},"days":{"type":"number","integer":true,"min":1,"max":365,"default":1},"date":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","patternError":"must be YYYY-MM-DD"}}},{"id":"task.isDone","group":"Task","name":"Task is done","description":"True when the task is done.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.isSubtask","group":"Task","name":"Task is subtask","description":"True when the task has a parent.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.hasSubtasks","group":"Task","name":"Task has subtasks","description":"True when the task has at least one subtask.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.age","group":"Task","name":"Task age","description":"Compares the task creation age.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"op":{"type":"enum","values":["olderThan","newerThan"],"default":"olderThan"},"amount":{"type":"number","integer":true,"min":1,"max":100000,"required":true,"default":1},"unit":{"type":"enum","values":["minute","hour","day"],"default":"day"}}},{"id":"task.updatedAge","group":"Task","name":"Task updated age","description":"Compares the task last-updated age.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"op":{"type":"enum","values":["olderThan","newerThan"],"default":"olderThan"},"amount":{"type":"number","integer":true,"min":1,"max":100000,"required":true,"default":1},"unit":{"type":"enum","values":["minute","hour","day"],"default":"day"}}},{"id":"task.isRecurring","group":"Task","name":"Task is recurring","description":"True when the task belongs to a recurring task configuration.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{}},{"id":"event.changedFields","group":"Event","name":"Event changed fields","description":"Checks which fields changed in a task update event.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"fields":{"type":"string[]","itemValues":["any","title","notes","projectId","tagIds","dueDay","timeEstimate","isDone","parentId"],"minItems":1,"required":true,"default":["any"]}}},{"id":"project.isArchived","group":"Project","name":"Project is archived","description":"Checks the project in the event context.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{}},{"id":"project.title","group":"Project","name":"Project title","description":"Checks the project title in the event context.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"match":{"type":"enum","values":["contains","startsWith","endsWith","equals","regex"],"default":"contains"},"value":{"type":"string","required":true}}},{"id":"time.weekday","group":"Time","name":"Day of week","description":"Checks the current weekday (ISO 1=Monday .. 7=Sunday).","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"weekdays":{"type":"number[]","minItems":1,"maxItems":7,"itemMin":1,"itemMax":7,"itemInteger":true,"required":true,"default":[1,2,3,4,5]}}},{"id":"time.between","group":"Time","name":"Time of day","description":"Checks the local time falls between two HH:MM values (overnight windows supported).","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"from":{"type":"string","required":true,"pattern":"^([01][0-9]|2[0-3]):[0-5][0-9]$","patternError":"must be HH:MM"},"to":{"type":"string","required":true,"pattern":"^([01][0-9]|2[0-3]):[0-5][0-9]$","patternError":"must be HH:MM"}}},{"id":"context.active","group":"Context","name":"Active work context","description":"Checks the active project, tag or Today context.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"type":{"type":"enum","values":["any","PROJECT","TAG","TODAY"],"default":"any"},"id":{"type":"string","maxLen":200}}},{"id":"counter.value","group":"Global","name":"Counter value","description":"Compares today's value of a simple counter.","taskRequired":false,"taskOptional":false,"irreversible":false,"params":{"counterId":{"type":"string","required":true,"maxLen":200},"op":{"type":"enum","values":["eq","ne","lt","lte","gt","gte"],"default":"gte"},"value":{"type":"number","required":true,"min":0,"integer":true}}}],"actions":[{"id":"task.addTags","group":"Task","name":"Add tags","description":"Adds one or more tags to the task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"tagIds":{"type":"string[]","minItems":1,"maxItems":20,"required":true},"createIfMissing":{"type":"boolean","default":true}}},{"id":"task.removeTags","group":"Task","name":"Remove tags","description":"Removes one or more tags from the task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"tagIds":{"type":"string[]","minItems":1,"maxItems":20,"required":true}}},{"id":"task.setTags","group":"Task","name":"Set tags","description":"Replaces all tags on the task with the given tags.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"tagIds":{"type":"string[]","minItems":0,"maxItems":20,"default":[]},"createIfMissing":{"type":"boolean","default":false}}},{"id":"task.moveToProject","group":"Task","name":"Move to project","description":"Moves the task to another project.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"projectId":{"type":"string","required":true,"maxLen":200}}},{"id":"task.moveToFolder","group":"Task","name":"Move to folder","description":"Moves the task to a project inside a folder (optionally choosing a specific project).","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"folderId":{"type":"string","required":true},"projectId":{"type":"string","maxLen":200}}},{"id":"task.setTitle","group":"Task","name":"Set title","description":"Sets the task title from a template.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"title":{"type":"string","required":true}}},{"id":"task.setNotes","group":"Task","name":"Set notes","description":"Replaces, appends or prepends the task notes using a template.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"mode":{"type":"enum","values":["set","append","prepend"],"default":"set"},"text":{"type":"string","default":""}}},{"id":"task.setDueDay","group":"Task","name":"Set due date","description":"Sets, moves or clears the task due date.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"mode":{"type":"enum","values":["today","tomorrow","inDays","date","clear"],"default":"today"},"days":{"type":"number","integer":true,"min":0,"max":365,"default":1},"date":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","patternError":"must be YYYY-MM-DD"}}},{"id":"task.setTimeEstimate","group":"Task","name":"Set time estimate","description":"Sets or adds the task time estimate in minutes.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{"mode":{"type":"enum","values":["set","add"],"default":"set"},"minutes":{"type":"number","integer":true,"min":0,"max":100000,"required":true,"default":15}}},{"id":"task.markDone","group":"Task","name":"Mark done","description":"Marks the task as done.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.reopen","group":"Task","name":"Reopen","description":"Sets the task back to not done.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.delete","group":"Task","name":"Delete task","description":"Deletes the task permanently. This action is irreversible.","taskRequired":true,"taskOptional":false,"irreversible":true,"params":{}},{"id":"task.create","group":"Task","name":"Create task","description":"Creates a new task from templates.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"title":{"type":"string","required":true},"projectId":{"type":"string","maxLen":200},"tagIds":{"type":"string[]","minItems":0,"maxItems":20,"default":[]},"notes":{"type":"string","maxLen":200,"default":""},"dueDay":{"type":"string","pattern":"^\\d{4}-\\d{2}-\\d{2}$","patternError":"must be YYYY-MM-DD"},"parentId":{"type":"enum","values":["none","triggering"],"default":"none"}}},{"id":"task.startTracking","group":"Task","name":"Start time tracking","description":"Starts the timer on the task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"task.stopTracking","group":"Task","name":"Stop time tracking","description":"Stops the running timer.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{}},{"id":"task.select","group":"Task","name":"Select task","description":"Opens the task detail panel for the task.","taskRequired":true,"taskOptional":false,"irreversible":false,"params":{}},{"id":"folder.applyTagToActiveTasks","group":"Folders","name":"Tag active tasks in folder","description":"Adds tags to active tasks in a folder; idempotent and capped at 200 tasks per run.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"folderId":{"type":"string","required":true},"includeSubfolders":{"type":"boolean","default":true},"tagIds":{"type":"string[]","minItems":1,"maxItems":20,"required":true},"createIfMissing":{"type":"boolean","default":true}}},{"id":"folder.moveTasksToProject","group":"Folders","name":"Move tasks in folder to project","description":"Moves active tasks in a folder to a project; capped at 200 tasks per run.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"folderId":{"type":"string","required":true},"includeSubfolders":{"type":"boolean","default":true},"projectId":{"type":"string","required":true,"maxLen":200}}},{"id":"tag.rename","group":"Tag","name":"Rename tag","description":"Renames an existing tag.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"tag":{"type":"string","required":true,"maxLen":200},"newTitle":{"type":"string","required":true}}},{"id":"project.create","group":"Project","name":"Create project","description":"Creates a new project.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"title":{"type":"string","required":true}}},{"id":"project.open","group":"Project","name":"Open project","description":"Navigates to a project view.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"projectId":{"type":"string","required":true,"maxLen":200}}},{"id":"project.archive","group":"Project","name":"Archive project","description":"Marks a project as archived.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"projectId":{"type":"string","required":true,"maxLen":200}}},{"id":"counter.increment","group":"Counters","name":"Increment counter","description":"Adds a value to a simple counter (creates it if missing).","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"counterId":{"type":"string","required":true,"maxLen":200,"pattern":"^[A-Za-z0-9_-]+$","patternError":"must be alphanumeric with hyphens or underscores"},"by":{"type":"number","integer":true,"min":1,"max":100000,"default":1}}},{"id":"counter.decrement","group":"Counters","name":"Decrement counter","description":"Subtracts a value from a simple counter, never below zero.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"counterId":{"type":"string","required":true,"maxLen":200,"pattern":"^[A-Za-z0-9_-]+$","patternError":"must be alphanumeric with hyphens or underscores"},"by":{"type":"number","integer":true,"min":1,"max":100000,"default":1}}},{"id":"counter.set","group":"Counters","name":"Set counter","description":"Sets today's value of a simple counter.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"counterId":{"type":"string","required":true,"maxLen":200,"pattern":"^[A-Za-z0-9_-]+$","patternError":"must be alphanumeric with hyphens or underscores"},"value":{"type":"number","integer":true,"min":0,"max":1000000,"required":true}}},{"id":"ui.snack","group":"UI","name":"Show snack message","description":"Shows a short message inside the app.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"message":{"type":"string","required":true},"snackType":{"type":"enum","values":["SUCCESS","INFO","WARNING","ERROR"],"default":"SUCCESS"}}},{"id":"ui.notify","group":"UI","name":"Send notification","description":"Shows a system notification.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"title":{"type":"string","required":true},"body":{"type":"string","default":""}}},{"id":"ui.dialog","group":"UI","name":"Show dialog","description":"Opens a plain text dialog inside the app.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"title":{"type":"string","default":"Sp-Automations"},"message":{"type":"string","required":true}}},{"id":"ui.openProject","group":"UI","name":"Open project","description":"Navigates to a project view.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"projectId":{"type":"string","required":true,"maxLen":200}}},{"id":"focus.overlay","group":"UI","name":"Toggle focus overlay","description":"Shows or hides the app focus overlay.","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"visible":{"type":"boolean","default":true}}},{"id":"context.setActive","group":"Context","name":"Switch active context","description":"Switches the active project or tag (or Today).","taskRequired":false,"taskOptional":true,"irreversible":false,"params":{"type":{"type":"enum","values":["PROJECT","TAG","TODAY"],"default":"TODAY"},"id":{"type":"string","maxLen":200}}}]};

  var WEEKDAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  var LIMITS = { maxName: 80, maxConditions: 10, maxActions: 15, maxPerMinute: 120, defaultPerMinute: 20 };
  var HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
  var DATE = /^\d{4}-\d{2}-\d{2}$/;
  var DANGEROUS_REGEX = /(\([^)]*[+*{][^)]*\))[+*{]/;

  function has(obj, k) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, k);
  }
  function clone(v) {
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
  function findEntry(kind, id) {
    var list = CATALOG[kind] || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function groups(kind) {
    var out = [];
    var byName = {};
    (CATALOG[kind] || []).forEach(function (e) {
      if (!has(byName, e.group)) {
        byName[e.group] = { group: e.group, items: [] };
        out.push(byName[e.group]);
      }
      byName[e.group].items.push(e);
    });
    return out;
  }
  function displayName(id, lookup) {
    var v = lookup ? lookup(id) : null;
    return v || id;
  }
  function nameOf(id, lookup) {
    if (!id) return '';
    return displayName(id, lookup);
  }
  function listNames(ids, lookup) {
    return (ids || []).map(function (id) { return nameOf(id, lookup); }).join(', ');
  }
  function scopePhrase(scope) {
    if (scope === 'root') return 'a top-level task';
    if (scope === 'subtask') return 'a subtask';
    return 'a task';
  }
  function fieldsLabel(fields) {
    return (fields || []).map(function (f) {
      return f === 'any' ? 'any field' : f === 'dueDay' ? 'due date' : f === 'timeEstimate' ? 'estimate' : f === 'projectId' ? 'project' : f === 'tagIds' ? 'tags' : f;
    }).join(', ');
  }
  function matchLabel(match) {
    if (match === 'startsWith') return 'starts with';
    if (match === 'endsWith') return 'ends with';
    if (match === 'equals') return 'equals';
    if (match === 'regex') return 'matches regex';
    return 'contains';
  }
  function opLabel(op) {
    return { lt: 'less than', lte: 'at most', eq: 'equal to', gte: 'at least', gt: 'greater than', ne: 'not' }[op] || op;
  }
  function minutesLabel(ms) {
    var m = Math.round((ms || 0) / 60000);
    return m + (m === 1 ? ' minute' : ' minutes');
  }
  function dayText(weekdays) {
    var days = weekdays && weekdays.length ? weekdays.slice().sort(function (a, b) { return a - b; }) : [1, 2, 3, 4, 5, 6, 7];
    if (days.length === 7) return 'every day';
    return days.map(function (d) { return WEEKDAY_NAMES[d]; }).join(', ');
  }

  function triggerPhrase(trigger, lookups) {
    var p = (trigger && trigger.params) || {};
    var l = lookups || {};
    switch (trigger && trigger.type) {
      case 'task.created':
        return scopePhrase(p.scope) + ' is created';
      case 'task.completed':
        return scopePhrase(p.scope) + ' is completed';
      case 'task.reopened':
        return 'a task is reopened';
      case 'task.updated': {
        var f = p.fields || [];
        if (!f.length || f.indexOf('any') !== -1) return 'a task is updated';
        return 'a task is updated (' + fieldsLabel(f) + ')';
      }
      case 'task.deleted':
        return 'a task is deleted';
      case 'task.tagAdded': {
        var ta = p.tagIds || [];
        return 'a tag is added to a task' + (ta.length ? ': ' + listNames(ta, l.tagTitle) : '');
      }
      case 'task.tagRemoved': {
        var tr = p.tagIds || [];
        return 'a tag is removed from a task' + (tr.length ? ': ' + listNames(tr, l.tagTitle) : '');
      }
      case 'task.movedToProject':
        return p.projectId ? 'a task is moved to project "' + nameOf(p.projectId, l.projectTitle) + '"' : 'a task is moved to another project';
      case 'task.movedToFolder':
        return 'a task is moved into folder "' + nameOf(p.folderId, l.folderName) + '"' + (p.includeSubfolders !== false ? ' (including subfolders)' : '');
      case 'task.scheduled':
        return 'a task is scheduled (due date set)';
      case 'task.unscheduled':
        return 'a task is unscheduled (due date cleared)';
      case 'task.trackingStarted':
        return 'time tracking starts on a task';
      case 'task.trackingStopped':
        return 'time tracking stops on a task';
      case 'subtask.created':
        return 'a subtask is created';
      case 'folder.taskCreated':
        return 'a task is created in folder "' + nameOf(p.folderId, l.folderName) + '"' + (p.includeSubfolders !== false ? ' (including subfolders)' : '');
      case 'folder.taskUpdated':
        return 'a task changes in folder "' + nameOf(p.folderId, l.folderName) + '"' + (p.includeSubfolders !== false ? ' (including subfolders)' : '');
      case 'project.updated':
        return p.projectId ? 'project "' + nameOf(p.projectId, l.projectTitle) + '" is updated' : 'a project is updated';
      case 'time.daily':
        return 'the time is ' + p.time + ' on ' + dayText(p.weekdays);
      case 'time.interval':
        return 'every ' + p.everyMinutes + ' minute' + (p.everyMinutes === 1 ? '' : 's');
      case 'day.changed':
        return 'the day changes';
      case 'day.finished':
        return 'the day is finished';
      case 'workcontext.changed': {
        var to = p.to || 'any';
        var suffix = '';
        if (to === 'PROJECT') suffix = ' to a project';
        else if (to === 'TAG') suffix = ' to a tag';
        else if (to === 'TODAY') suffix = ' to Today';
        if (p.contextId) {
          suffix += ' "' + nameOf(p.contextId, to === 'PROJECT' ? l.projectTitle : to === 'TAG' ? l.tagTitle : null) + '"';
        }
        return 'the active work context changes' + suffix;
      }
      case 'manual.run':
        return 'the automation is run manually';
      case 'shortcut.run':
        return 'the automation shortcut is pressed';
      default:
        return trigger ? String(trigger.type) : 'unknown trigger';
    }
  }

  function conditionPhrase(item, lookups) {
    var p = (item && item.params) || {};
    var l = lookups || {};
    var phrase;
    switch (item && item.type) {
      case 'task.title':
        phrase = 'task title ' + matchLabel(p.match) + ' "' + p.value + '"';
        break;
      case 'task.notes':
        phrase = 'task notes ' + matchLabel(p.match) + ' "' + p.value + '"';
        break;
      case 'task.project': {
        var names = (p.projectIds || []).map(function (id) {
          var v = l.projectTitle ? l.projectTitle(id) : null;
          return '"' + (v || id) + '"';
        });
        if (p.op === 'isNot') phrase = 'project is not ' + names.join(' or ');
        else if (p.op === 'in') phrase = 'project is one of ' + names.join(', ');
        else phrase = 'project is ' + (names[0] || '""');
        break;
      }
      case 'task.folder': {
        var fn = (l.folderName && l.folderName(p.folderId)) || p.folderId;
        phrase = 'task is in folder "' + fn + '"' + (p.includeSubfolders !== false ? ' (including subfolders)' : '');
        break;
      }
      case 'task.tags': {
        var list = listNames(p.tagIds, l.tagTitle);
        if (p.match === 'hasNone') phrase = list ? 'task has none of the tags: ' + list : 'task has no tags';
        else if (p.match === 'hasAll') phrase = 'task has all tags: ' + list;
        else phrase = 'task has any tag: ' + list;
        break;
      }
      case 'task.timeEstimate':
        phrase = 'time estimate is ' + opLabel(p.op) + ' ' + minutesLabel(p.ms);
        break;
      case 'task.timeSpent':
        phrase = 'time spent is ' + opLabel(p.op) + ' ' + minutesLabel(p.ms);
        break;
      case 'task.dueDay':
        if (p.op === 'empty') phrase = 'task has no due date';
        else if (p.op === 'notEmpty') phrase = 'task has a due date';
        else if (p.op === 'today') phrase = 'task is due today';
        else if (p.op === 'tomorrow') phrase = 'task is due tomorrow';
        else if (p.op === 'overdue') phrase = 'task is overdue';
        else if (p.op === 'withinDays') phrase = 'task is due within ' + (p.days || 1) + ' day(s)';
        else if (p.op === 'before') phrase = 'task is due before ' + p.date;
        else if (p.op === 'after') phrase = 'task is due after ' + p.date;
        else phrase = 'task due date matches';
        break;
      case 'task.isDone':
        phrase = 'task is done';
        break;
      case 'task.isSubtask':
        phrase = 'task is a subtask';
        break;
      case 'task.hasSubtasks':
        phrase = 'task has subtasks';
        break;
      case 'task.age':
        phrase = 'task was created ' + (p.op === 'newerThan' ? 'less than ' : 'more than ') + p.amount + ' ' + p.unit + '(s) ago';
        break;
      case 'task.updatedAge':
        phrase = 'task was updated ' + (p.op === 'newerThan' ? 'less than ' : 'more than ') + p.amount + ' ' + p.unit + '(s) ago';
        break;
      case 'task.isRecurring':
        phrase = 'task is recurring';
        break;
      case 'event.changedFields':
        phrase = 'changed fields include: ' + (p.fields || []).join(', ');
        break;
      case 'project.isArchived':
        phrase = 'project is archived';
        break;
      case 'project.title':
        phrase = 'project title ' + matchLabel(p.match) + ' "' + p.value + '"';
        break;
      case 'time.weekday':
        phrase = 'weekday is ' + (p.weekdays || []).slice().sort(function (a, b) { return a - b; }).map(function (d) { return WEEKDAY_NAMES[d]; }).join(', ');
        break;
      case 'time.between':
        phrase = 'time is between ' + p.from + ' and ' + p.to;
        break;
      case 'context.active': {
        var type = p.type || 'any';
        if (type === 'any') phrase = 'active context is set';
        else if (type === 'TODAY') phrase = 'active context is Today';
        else {
          var label = type === 'PROJECT' ? 'project' : 'tag';
          var lookup = type === 'PROJECT' ? l.projectTitle : l.tagTitle;
          var nm = p.id ? ' "' + ((lookup && lookup(p.id)) || p.id) + '"' : '';
          phrase = 'active context is a ' + label + nm;
        }
        break;
      }
      case 'counter.value':
        phrase = 'counter "' + p.counterId + '" is ' + opLabel(p.op) + ' ' + p.value;
        break;
      default:
        phrase = item ? String(item.type) : 'unknown condition';
    }
    return item && item.negate ? 'NOT ' + phrase : phrase;
  }

  function actionPhrase(action, lookups) {
    var p = (action && action.params) || {};
    var l = lookups || {};
    switch (action && action.type) {
      case 'task.addTags':
        return 'add tags: ' + (p.tagIds || []).map(function (id) { return displayName(id, l.tagTitle); }).join(', ');
      case 'task.removeTags':
        return 'remove tags: ' + (p.tagIds || []).map(function (id) { return displayName(id, l.tagTitle); }).join(', ');
      case 'task.setTags': {
        var names = (p.tagIds || []).map(function (id) { return displayName(id, l.tagTitle); }).join(', ');
        return 'set tags to: ' + (names || '(none)');
      }
      case 'task.moveToProject':
        return 'move task to project "' + displayName(p.projectId, l.projectTitle) + '"';
      case 'task.moveToFolder':
        return 'move task to folder "' + displayName(p.folderId, l.folderName) + '"' + (p.projectId ? ' (project ' + displayName(p.projectId, l.projectTitle) + ')' : '');
      case 'task.setTitle':
        return 'set title to "' + p.title + '"';
      case 'task.setNotes': {
        var modeText = p.mode === 'append' ? 'append to notes' : p.mode === 'prepend' ? 'prepend to notes' : 'set notes to';
        return modeText + ' "' + (p.text || '') + '"';
      }
      case 'task.setDueDay':
        if (p.mode === 'clear') return 'clear due date';
        if (p.mode === 'today') return 'set due date to today';
        if (p.mode === 'tomorrow') return 'set due date to tomorrow';
        if (p.mode === 'inDays') return 'set due date in ' + (p.days || 0) + ' day(s)';
        return 'set due date to ' + p.date;
      case 'task.setTimeEstimate':
        return (p.mode === 'add' ? 'add ' : 'set ') + p.minutes + ' min to estimate';
      case 'task.markDone':
        return 'mark task done';
      case 'task.reopen':
        return 'reopen task';
      case 'task.delete':
        return 'delete task';
      case 'task.create':
        return 'create task "' + p.title + '"' + (p.projectId ? ' in project ' + p.projectId : '');
      case 'task.startTracking':
        return 'start time tracking';
      case 'task.stopTracking':
        return 'stop time tracking';
      case 'task.select':
        return 'select task';
      case 'folder.applyTagToActiveTasks':
        return (
          'add tags (' + (p.tagIds || []).map(function (id) { return displayName(id, l.tagTitle); }).join(', ') +
          ') to active tasks in folder "' + displayName(p.folderId, l.folderName) + '"' +
          (p.includeSubfolders !== false ? ' (including subfolders)' : '')
        );
      case 'folder.moveTasksToProject':
        return (
          'move active tasks in folder "' + displayName(p.folderId, l.folderName) + '"' +
          (p.includeSubfolders !== false ? ' (including subfolders)' : '') +
          ' to project "' + displayName(p.projectId, l.projectTitle) + '"'
        );
      case 'tag.rename':
        return 'rename tag "' + p.tag + '" to "' + p.newTitle + '"';
      case 'project.create':
        return 'create project "' + p.title + '"';
      case 'project.open':
        return 'open project "' + displayName(p.projectId, l.projectTitle) + '"';
      case 'project.archive':
        return 'archive project "' + displayName(p.projectId, l.projectTitle) + '"';
      case 'counter.increment':
        return 'increment counter "' + p.counterId + '" by ' + (p.by || 1);
      case 'counter.decrement':
        return 'decrement counter "' + p.counterId + '" by ' + (p.by || 1);
      case 'counter.set':
        return 'set counter "' + p.counterId + '" to ' + p.value;
      case 'ui.snack':
        return 'show message "' + p.message + '"';
      case 'ui.notify':
        return 'send notification "' + p.title + '"';
      case 'ui.dialog':
        return 'show dialog "' + p.title + '": ' + p.message;
      case 'ui.openProject':
        return 'open project "' + displayName(p.projectId, l.projectTitle) + '"';
      case 'focus.overlay':
        return (p.visible !== false ? 'show' : 'hide') + ' focus overlay';
      case 'context.setActive':
        if (p.type === 'TODAY') return 'switch active context to Today';
        if (p.type === 'PROJECT') return 'switch active project to "' + displayName(p.id, l.projectTitle) + '"';
        return 'switch active tag to "' + displayName(p.id, l.tagTitle) + '"';
      default:
        return action ? String(action.type) : 'unknown action';
    }
  }

  function sentence(rule, lookups) {
    var s = (UI.strings && UI.strings.sentence) || { when: 'When', if: 'If', and: 'and', or: 'or', then: 'Then' };
    var trig = rule && rule.trigger ? rule.trigger : { type: 'manual.run', params: {} };
    var whenText = triggerPhrase(trig, lookups);
    var group = (rule && rule.conditions) || { combinator: 'all', items: [] };
    var items = group.items || [];
    var ifs = items.map(function (c) { return conditionPhrase(c, lookups); });
    var actions = (rule && rule.actions) || [];
    var thens = actions.map(function (a) { return actionPhrase(a, lookups); });
    var joiner = group.combinator === 'any' ? ' ' + s.or + ' ' : ' ' + s.and + ' ';
    var text = s.when + ' ' + whenText;
    if (ifs.length) text += ' · ' + s.if + ' ' + ifs.join(joiner);
    text += ' · ' + s.then + ' ' + (thens.length ? thens.join('; ') : '(no actions yet)');
    return {
      when: whenText,
      ifs: ifs,
      then: thens,
      ifText: ifs.join(joiner),
      thenText: thens.join('; '),
      text: text,
    };
  }

  function defaultParams(kind, id) {
    var entry = findEntry(kind, id);
    var out = {};
    var desc = (entry && entry.params) || {};
    Object.keys(desc).forEach(function (k) {
      if (has(desc[k], 'default')) out[k] = clone(desc[k].default);
    });
    return out;
  }

  function newTrigger(id) {
    if (!findEntry('triggers', id)) return null;
    return { type: id, params: defaultParams('triggers', id) };
  }
  function newCondition(id) {
    if (!findEntry('conditions', id)) return null;
    return { type: id, params: defaultParams('conditions', id), negate: false };
  }
  function newAction(id) {
    if (!findEntry('actions', id)) return null;
    return { type: id, params: defaultParams('actions', id) };
  }

  function newId() {
    var s = 'r_';
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    for (var i = 0; i < 10; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function newDraft() {
    return {
      id: newId(),
      name: 'New automation',
      isEnabled: true,
      trigger: { type: 'task.created', params: { scope: 'any' } },
      conditions: { combinator: 'all', items: [] },
      actions: [],
      options: { onError: 'continue', maxPerMinute: LIMITS.defaultPerMinute },
      meta: { createdAt: 0, updatedAt: 0, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
    };
  }

  function cloneDraft(rule) {
    var c = clone(rule);
    if (!c.conditions) c.conditions = { combinator: 'all', items: [] };
    if (!c.options) c.options = { onError: 'continue', maxPerMinute: LIMITS.defaultPerMinute };
    return c;
  }

  function isDirty(a, b) {
    if (!a && !b) return false;
    var strip = function (r) {
      var c = clone(r);
      if (c && c.meta) delete c.meta;
      return JSON.stringify(c);
    };
    return strip(a) !== strip(b);
  }

  function paramLabel(key) {
    var labels = (UI.strings && UI.strings.builder && UI.strings.builder.paramLabels) || {};
    return has(labels, key) ? labels[key] : key;
  }

  // True when a param applies to the current selection (used to hide irrelevant inputs).
  function isParamVisible(kind, id, key, params) {
    var p = params || {};
    if (kind === 'conditions' && id === 'task.dueDay') {
      if (key === 'days') return p.op === 'withinDays';
      if (key === 'date') return p.op === 'before' || p.op === 'after';
    }
    if (id === 'task.setDueDay') {
      if (key === 'days') return p.mode === 'inDays';
      if (key === 'date') return p.mode === 'date';
    }
    if ((id === 'workcontext.changed' || id === 'context.active' || id === 'context.setActive')) {
      if (key === 'contextId' || key === 'id') {
        var t = p.to || p.type;
        return t === 'PROJECT' || t === 'TAG';
      }
    }
    if (kind === 'actions' && id === 'task.moveToFolder' && key === 'projectId') return false;
    if (kind === 'triggers' && id === 'task.movedToProject' && key === 'projectId') return false;
    return true;
  }

  function checkRegex(pattern) {
    if (typeof pattern !== 'string') return 'must be a string';
    if (pattern.length > 128) return 'is too long (max 128 chars)';
    if (DANGEROUS_REGEX.test(pattern)) return 'contains nested quantifiers that may cause catastrophic backtracking';
    try {
      new RegExp(pattern, 'i');
    } catch (e) {
      return 'is not a valid regular expression';
    }
    return null;
  }

  function validateParams(params, descriptor, path, errors) {
    var input = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
    if (params !== undefined && (params === null || typeof params !== 'object' || Array.isArray(params))) {
      errors.push({ path: path, message: 'must be an object' });
      return;
    }
    var desc = descriptor || {};
    Object.keys(input).forEach(function (k) {
      if (!has(desc, k)) errors.push({ path: path + '.' + k, message: 'unknown parameter' });
    });
    Object.keys(desc).forEach(function (k) {
      var d = desc[k];
      var v = has(input, k) ? input[k] : undefined;
      var p = path + '.' + k;
      if (v === undefined) {
        if (has(d, 'default')) return;
        if (d.required) errors.push({ path: p, message: 'is required' });
        return;
      }
      if (d.type === 'string') {
        if (typeof v !== 'string') return errors.push({ path: p, message: 'must be a string' });
        if (d.required && v.length === 0) return errors.push({ path: p, message: 'must not be empty' });
        if (v.length > (d.maxLen || 200)) return errors.push({ path: p, message: 'is too long (max ' + (d.maxLen || 200) + ')' });
        if (d.pattern && !new RegExp(d.pattern).test(v)) return errors.push({ path: p, message: d.patternError || 'has an invalid format' });
      } else if (d.type === 'enum') {
        if (typeof v !== 'string' || d.values.indexOf(v) === -1) errors.push({ path: p, message: 'must be one of: ' + d.values.join(', ') });
      } else if (d.type === 'boolean') {
        if (typeof v !== 'boolean') errors.push({ path: p, message: 'must be true or false' });
      } else if (d.type === 'number') {
        if (typeof v !== 'number' || !isFinite(v)) return errors.push({ path: p, message: 'must be a number' });
        if (d.integer && Math.floor(v) !== v) return errors.push({ path: p, message: 'must be an integer' });
        if (has(d, 'min') && v < d.min) return errors.push({ path: p, message: 'must be >= ' + d.min });
        if (has(d, 'max') && v > d.max) return errors.push({ path: p, message: 'must be <= ' + d.max });
      } else if (d.type === 'string[]') {
        if (!Array.isArray(v)) return errors.push({ path: p, message: 'must be an array of strings' });
        var minI = has(d, 'minItems') ? d.minItems : 0;
        var maxI = has(d, 'maxItems') ? d.maxItems : 50;
        if (v.length < minI) return errors.push({ path: p, message: 'needs at least ' + minI + ' item(s)' });
        if (v.length > maxI) return errors.push({ path: p, message: 'has too many items (max ' + maxI + ')' });
        for (var i = 0; i < v.length; i++) {
          if (typeof v[i] !== 'string' || v[i].length === 0) return errors.push({ path: p + '[' + i + ']', message: 'must be a non-empty string' });
          if (d.itemValues && d.itemValues.indexOf(v[i]) === -1) return errors.push({ path: p + '[' + i + ']', message: 'must be one of: ' + d.itemValues.join(', ') });
        }
      } else if (d.type === 'number[]') {
        if (!Array.isArray(v)) return errors.push({ path: p, message: 'must be an array of numbers' });
        var minN = has(d, 'minItems') ? d.minItems : 0;
        var maxN = has(d, 'maxItems') ? d.maxItems : 50;
        if (v.length < minN) return errors.push({ path: p, message: 'needs at least ' + minN + ' item(s)' });
        if (v.length > maxN) return errors.push({ path: p, message: 'has too many items (max ' + maxN + ')' });
        for (var j = 0; j < v.length; j++) {
          if (typeof v[j] !== 'number' || !isFinite(v[j]) || Math.floor(v[j]) !== v[j]) return errors.push({ path: p + '[' + j + ']', message: 'must be an integer' });
          if (has(d, 'itemMin') && v[j] < d.itemMin) return errors.push({ path: p + '[' + j + ']', message: 'must be >= ' + d.itemMin });
          if (has(d, 'itemMax') && v[j] > d.itemMax) return errors.push({ path: p + '[' + j + ']', message: 'must be <= ' + d.itemMax });
        }
      }
    });
  }

  function validateEntry(kind, raw, path, errors) {
    var registry = kind === 'triggers' ? 'triggers' : kind === 'conditions' ? 'conditions' : 'actions';
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push({ path: path, message: 'must be an object' });
      return null;
    }
    var entry = findEntry(registry, raw.type);
    if (!entry) {
      errors.push({ path: path + '.type', message: 'unknown ' + kind.replace(/s$/, '') + ' "' + raw.type + '"' });
      return null;
    }
    validateParams(raw.params, entry.params, path + '.params', errors);
    if (kind === 'conditions') {
      if (raw.negate !== undefined && typeof raw.negate !== 'boolean') errors.push({ path: path + '.negate', message: 'must be true or false' });
      if ((entry.id === 'task.title' || entry.id === 'task.notes' || entry.id === 'project.title') && raw.params && raw.params.match === 'regex') {
        var re = checkRegex(raw.params.value);
        if (re) errors.push({ path: path + '.params.value', message: re });
      }
    }
    return entry;
  }

  function validateDraft(draft) {
    var errors = [];
    var irreversible = [];
    if (!draft || typeof draft !== 'object') return { ok: false, errors: [{ path: 'automation', message: 'must be an object' }], irreversible: [] };
    if (typeof draft.name !== 'string' || draft.name.trim().length === 0) errors.push({ path: 'name', message: 'is required' });
    else if (draft.name.length > LIMITS.maxName) errors.push({ path: 'name', message: 'is too long (max ' + LIMITS.maxName + ')' });

    validateEntry('triggers', draft.trigger, 'trigger', errors);

    var group = draft.conditions;
    if (!group || typeof group !== 'object') errors.push({ path: 'conditions', message: 'must be an object' });
    else {
      if (group.combinator !== 'all' && group.combinator !== 'any') errors.push({ path: 'conditions.combinator', message: 'must be "all" or "any"' });
      if (!Array.isArray(group.items)) errors.push({ path: 'conditions.items', message: 'must be an array' });
      else {
        if (group.items.length > LIMITS.maxConditions) errors.push({ path: 'conditions.items', message: 'too many conditions (max ' + LIMITS.maxConditions + ')' });
        group.items.forEach(function (c, i) { validateEntry('conditions', c, 'conditions.items[' + i + ']', errors); });
      }
    }

    if (!Array.isArray(draft.actions)) errors.push({ path: 'actions', message: 'must be an array' });
    else {
      if (draft.actions.length === 0) errors.push({ path: 'actions', message: 'needs at least one action' });
      if (draft.actions.length > LIMITS.maxActions) errors.push({ path: 'actions', message: 'too many actions (max ' + LIMITS.maxActions + ')' });
      draft.actions.forEach(function (a, i) {
        var entry = validateEntry('actions', a, 'actions[' + i + ']', errors);
        if (entry && entry.irreversible) irreversible.push(i);
      });
    }

    if (draft.options) {
      if (draft.options.onError !== undefined && draft.options.onError !== 'continue' && draft.options.onError !== 'halt') {
        errors.push({ path: 'options.onError', message: 'must be "continue" or "halt"' });
      }
      if (draft.options.maxPerMinute !== undefined) {
        var m = draft.options.maxPerMinute;
        if (typeof m !== 'number' || !isFinite(m) || Math.floor(m) !== m || m < 1 || m > LIMITS.maxPerMinute) {
          errors.push({ path: 'options.maxPerMinute', message: 'must be an integer 1..' + LIMITS.maxPerMinute });
        }
      }
    }
    return { ok: errors.length === 0, errors: errors, irreversible: irreversible };
  }

  UI.presenter = {
    CATALOG: CATALOG,
    LIMITS: LIMITS,
    entry: findEntry,
    list: function (kind) { return (CATALOG[kind] || []).slice(); },
    groups: groups,
    triggerPhrase: triggerPhrase,
    conditionPhrase: conditionPhrase,
    actionPhrase: actionPhrase,
    sentence: sentence,
    defaultParams: defaultParams,
    newTrigger: newTrigger,
    newCondition: newCondition,
    newAction: newAction,
    newId: newId,
    newDraft: newDraft,
    cloneDraft: cloneDraft,
    isDirty: isDirty,
    paramLabel: paramLabel,
    isParamVisible: isParamVisible,
    validateDraft: validateDraft,
    checkRegex: checkRegex,
  };
})(typeof window !== 'undefined' ? window : globalThis);
