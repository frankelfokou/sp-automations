(function (SpA) {
  'use strict';

  var U = SpA.util;

  var FIELDS = [
    'title',
    'notes',
    'projectId',
    'tagIds',
    'dueDay',
    'dueWithTime',
    'deadlineDay',
    'timeEstimate',
    'timeSpent',
    'isDone',
    'parentId',
    'repeatCfgId',
  ];

  function snapshotOf(task) {
    if (!task || typeof task.id !== 'string') return null;
    var s = { id: task.id };
    FIELDS.forEach(function (f) {
      if (f === 'tagIds') s.tagIds = Array.isArray(task.tagIds) ? task.tagIds.slice() : [];
      else if (U.hasOwn(task, f) || task[f] !== undefined) s[f] = task[f] === undefined ? null : task[f];
    });
    if (s.parentId === undefined) s.parentId = null;
    return s;
  }

  function tagsOf(s) {
    return Array.isArray(s && s.tagIds) ? s.tagIds : [];
  }

  function computeDiff(prev, curr, changes) {
    var changedFields = [];
    var changesObj = U.isPlainObject(changes) ? changes : {};
    Object.keys(changesObj).forEach(function (k) {
      if (changedFields.indexOf(k) === -1) changedFields.push(k);
    });
    FIELDS.forEach(function (f) {
      if (!prev || !curr) return;
      if (f === 'tagIds') return;
      var a = prev[f] === undefined ? null : prev[f];
      var b = curr[f] === undefined ? null : curr[f];
      if (JSON.stringify(a) !== JSON.stringify(b) && changedFields.indexOf(f) === -1) {
        changedFields.push(f);
      }
    });
    var prevTags = tagsOf(prev);
    var currTags = tagsOf(curr);
    var tagsAdded = [];
    var tagsRemoved = [];
    if (prev) {
      tagsAdded = currTags.filter(function (t) {
        return prevTags.indexOf(t) === -1;
      });
      tagsRemoved = prevTags.filter(function (t) {
        return currTags.indexOf(t) === -1;
      });
    }
    if (tagsAdded.length || tagsRemoved.length) {
      if (changedFields.indexOf('tagIds') === -1) changedFields.push('tagIds');
    }
    var reopened = !!prev && prev.isDone === true && curr && curr.isDone === false;
    return {
      changedFields: changedFields,
      tagsAdded: tagsAdded,
      tagsRemoved: tagsRemoved,
      reopened: reopened,
    };
  }

  function create() {
    var store = {};
    return {
      load(tasks) {
        store = {};
        (tasks || []).forEach(function (t) {
          var s = snapshotOf(t);
          if (s) store[s.id] = s;
        });
        return Object.keys(store).length;
      },
      get(id) {
        return U.hasOwn(store, id) ? U.clone(store[id]) : null;
      },
      set(task) {
        var s = snapshotOf(task);
        if (!s) return null;
        var previous = store[s.id] ? U.clone(store[s.id]) : null;
        store[s.id] = s;
        return previous;
      },
      updateFromTask(task) {
        var s = snapshotOf(task);
        if (!s) return null;
        var prev = store[s.id] ? U.clone(store[s.id]) : null;
        var diff = computeDiff(prev, s, null);
        store[s.id] = s;
        return { previous: prev, current: s, hasSnapshot: !!prev, diff: diff };
      },
      applyUpdate(task, changes) {
        var s = snapshotOf(task);
        if (!s) return null;
        var prev = store[s.id] ? U.clone(store[s.id]) : null;
        var diff = computeDiff(prev, s, changes);
        store[s.id] = s;
        return { previous: prev, current: s, hasSnapshot: !!prev, diff: diff };
      },
      remove(id) {
        var prev = store[id] ? U.clone(store[id]) : null;
        delete store[id];
        return prev;
      },
      clear() {
        store = {};
      },
      size() {
        return Object.keys(store).length;
      },
    };
  }

  SpA.snapshot = {
    FIELDS: FIELDS,
    snapshotOf: snapshotOf,
    computeDiff: computeDiff,
    create: create,
  };
})(SpA);
