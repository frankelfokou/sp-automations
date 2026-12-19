(function (SpA) {
  'use strict';

  var U = SpA.util;
  var S = SpA.schema;
  var K = S.STORAGE_KEYS;

  var WEEKDAY_MAP = { sun: 7, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

  function errText(e) {
    return e && e.message ? e.message : String(e);
  }

  function parseJsonSafe(raw, label, errors) {
    if (raw === null || raw === undefined) return { present: false, value: null };
    if (typeof raw !== 'string') {
      errors.push(label + ': stored data is not text');
      return { present: true, value: null };
    }
    try {
      return { present: true, value: JSON.parse(raw) };
    } catch (e) {
      errors.push(label + ' storage is corrupted: ' + errText(e));
      return { present: true, value: null };
    }
  }

  function sizeOf(value) {
    return U.bytes(JSON.stringify(value));
  }

  function migrateV1(input, registries) {
    var list = Array.isArray(input) ? input : input && Array.isArray(input.rules) ? input.rules : null;
    if (!list) return { ok: false, error: 'v1 import must be an array of rules', rules: [], skipped: [] };
    var out = [];
    var skipped = [];
    list.forEach(function (r, index) {
      var label = r && typeof r.name === 'string' ? r.name : 'rule #' + index;
      if (!U.isPlainObject(r) || !U.isPlainObject(r.trigger)) {
        skipped.push({ index: index, name: label, reason: 'invalid rule shape' });
        return;
      }
      var trigType = null;
      var trigParams = {};
      var t = r.trigger.type;
      if (t === 'taskCompleted') trigType = 'task.completed';
      else if (t === 'taskCreated') trigType = 'task.created';
      else if (t === 'taskUpdated') trigType = 'task.updated';
      else if (t === 'taskStarted') trigType = 'task.trackingStarted';
      else if (t === 'taskStopped') trigType = 'task.trackingStopped';
      else if (t === 'timeBased') {
        trigType = 'time.daily';
        var tm = typeof r.trigger.value === 'string' ? r.trigger.value.replace(/^\d:\d\d$/, '0$&') : '09:00';
        trigParams = { time: /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(tm) ? tm : '09:00', weekdays: [1, 2, 3, 4, 5, 6, 7] };
      } else if (t === 'shortcut') trigType = 'shortcut.run';
      if (!trigType) {
        skipped.push({ index: index, name: label, reason: 'unsupported trigger: ' + String(t) });
        return;
      }
      var timeout = String(r.trigger.value || '').trim();
      var conditions = [];
      var condOk = true;
      (Array.isArray(r.conditions) ? r.conditions : []).forEach(function (c) {
        if (!condOk) return;
        var value = c && c.value !== undefined ? String(c.value) : '';
        var type = c && c.type;
        if (type === 'titleContains') conditions.push({ type: 'task.title', params: { match: c.isRegex ? 'regex' : 'contains', value: value }, negate: false });
        else if (type === 'titleStartsWith') conditions.push({ type: 'task.title', params: { match: c.isRegex ? 'regex' : 'startsWith', value: value }, negate: false });
        else if (type === 'projectIs') conditions.push({ type: 'task.project', params: { op: 'is', projectIds: [value] }, negate: false });
        else if (type === 'hasTag') conditions.push({ type: 'task.tags', params: { match: 'hasAny', tagIds: [value] }, negate: false });
        else if (type === 'weekdayIs') {
          var days = [];
          value.toLowerCase().split(',').forEach(function (d) {
            var k = d.trim().slice(0, 3);
            if (WEEKDAY_MAP[k] && days.indexOf(WEEKDAY_MAP[k]) === -1) days.push(WEEKDAY_MAP[k]);
          });
          if (!days.length) {
            condOk = false;
            skipped.push({ index: index, name: label, reason: 'unsupported weekday value: ' + value });
            return;
          }
          conditions.push({ type: 'time.weekday', params: { weekdays: days }, negate: false });
        } else {
          condOk = false;
          skipped.push({ index: index, name: label, reason: 'unsupported condition: ' + String(type) });
        }
      });
      if (!condOk) return;
      var actions = [];
      var actOk = true;
      (Array.isArray(r.actions) ? r.actions : []).forEach(function (a) {
        if (!actOk) return;
        var value = a && a.value !== undefined ? String(a.value) : '';
        var type = a && a.type;
        if (type === 'createTask') actions.push({ type: 'task.create', params: { title: value || 'New task' } });
        else if (type === 'deleteTask') actions.push({ type: 'task.delete', params: {} });
        else if (type === 'addTag') actions.push({ type: 'task.addTags', params: { tagIds: [value], createIfMissing: true } });
        else if (type === 'removeTag') actions.push({ type: 'task.removeTags', params: { tagIds: [value] } });
        else if (type === 'moveToProject') actions.push({ type: 'task.moveToProject', params: { projectId: value } });
        else if (type === 'displaySnack') actions.push({ type: 'ui.snack', params: { message: value || 'Automation ran' } });
        else if (type === 'displayDialog') actions.push({ type: 'ui.dialog', params: { title: 'Sp-Automations', message: value || '' } });
        else if (type === 'webhook') {
          // dropped with report (F3)
        } else {
          actOk = false;
          skipped.push({ index: index, name: label, reason: 'unsupported action: ' + String(type) });
        }
      });
      if (!actOk) return;
      if (!actions.length) {
        skipped.push({ index: index, name: label, reason: 'no supported actions remain (webhook is not supported)' });
        return;
      }
      var candidate = S.newRule(0, {
        id: U.newId('r'),
        name: String(r.name || 'Imported automation').slice(0, 80),
        isEnabled: r.isEnabled !== false,
        trigger: { type: trigType, params: trigParams },
        conditions: { combinator: 'all', items: conditions },
        actions: actions,
      });
      var v = SpA.validate.rule(candidate, registries);
      if (!v.ok) {
        skipped.push({ index: index, name: label, reason: 'invalid rule: ' + v.errors[0] });
        return;
      }
      out.push(v.rule);
    });
    return { ok: true, rules: out, skipped: skipped, total: list.length };
  }

  function createStorage(opts) {
    opts = opts || {};
    var api = opts.api;
    if (!api) throw new Error('storage.create requires api');
    var nowFn = opts.now || function () { return Date.now(); };
    var setT = opts.setTimeout || setTimeout;
    var clearT = opts.clearTimeout || clearTimeout;
    var flushDelay = opts.flushDelay || 1200;

    var doc = S.emptyDoc();
    var settings = S.defaultSettings();
    var schedState = S.emptySchedState();
    var errors = [];
    var warnings = [];
    var corrupt = false;
    var dirty = { rules: false, settings: false, sched: false };
    var timer = null;
    var flushChain = Promise.resolve();
    var writeCount = 0;

    function error(msg) {
      errors.push(msg);
      if (typeof opts.onError === 'function') opts.onError(msg);
    }

    function scheduleFlush() {
      if (timer !== null) clearT(timer);
      timer = setT(function () {
        timer = null;
        flush().catch(function (e) {
          error('Scheduled save failed: ' + errText(e));
        });
      }, flushDelay);
      if (timer && typeof timer.unref === 'function') timer.unref();
    }

    function checkSize() {
      var json = JSON.stringify(doc);
      var bytes = U.bytes(json);
      if (bytes > S.LIMITS.maxBlobBytes) {
        return { ok: false, error: 'Automation storage exceeds the 256 KB limit (' + bytes + ' bytes)' };
      }
      warnings = [];
      if (bytes > S.LIMITS.warnBlobBytes) {
        warnings.push('Automation storage is above 192 KB (' + bytes + ' bytes) and close to the 256 KB limit');
      }
      return { ok: true, json: json, bytes: bytes };
    }

    function flush() {
      var run = async function () {
        var results = [];
        if (dirty.rules) {
          var size = checkSize();
          if (!size.ok) {
            error(size.error);
            results.push({ key: K.rules, ok: false, error: size.error });
          } else {
            try {
              await api.persistDataSynced(size.json, K.rules);
              dirty.rules = false;
              writeCount += 1;
              results.push({ key: K.rules, ok: true });
            } catch (e) {
              error('Failed to save automations: ' + errText(e));
              results.push({ key: K.rules, ok: false, error: errText(e) });
            }
          }
        }
        if (dirty.settings) {
          try {
            await api.persistDataSynced(JSON.stringify(settings), K.settings);
            dirty.settings = false;
            writeCount += 1;
            results.push({ key: K.settings, ok: true });
          } catch (e) {
            error('Failed to save settings: ' + errText(e));
            results.push({ key: K.settings, ok: false, error: errText(e) });
          }
        }
        if (dirty.sched) {
          try {
            await api.persistDataSynced(JSON.stringify(schedState), K.sched);
            dirty.sched = false;
            writeCount += 1;
            results.push({ key: K.sched, ok: true });
          } catch (e) {
            error('Failed to save scheduler state: ' + errText(e));
            results.push({ key: K.sched, ok: false, error: errText(e) });
          }
        }
        return { ok: results.every(function (r) { return r.ok; }), results: results };
      };
      var p = flushChain.then(run, run);
      flushChain = p.then(function () {}, function () {});
      return p;
    }

    async function load(registries) {
      errors = [];
      warnings = [];
      corrupt = false;
      var rawRules = await api.loadSyncedData(K.rules);
      var parsed = parseJsonSafe(rawRules, 'Automations', errors);
      if (parsed.present) {
        var vd = parsed.value ? SpA.validate.doc(parsed.value, registries) : null;
        if (!vd) {
          if (!errors.length) errors.push('Automations storage is corrupted');
          doc = S.emptyDoc();
          corrupt = true;
        } else if (!vd.ok) {
          vd.errors.slice(0, 10).forEach(function (e) {
            errors.push('Automations config: ' + e);
          });
          doc = S.emptyDoc();
          corrupt = true;
        } else {
          doc = vd.doc;
        }
      } else {
        doc = S.emptyDoc();
      }
      var rawSettings = await api.loadSyncedData(K.settings);
      var parsedS = parseJsonSafe(rawSettings, 'Settings', errors);
      if (parsedS.present && parsedS.value) {
        var vs = SpA.validate.settings(parsedS.value);
        if (vs.ok) settings = vs.settings;
        else {
          vs.errors.forEach(function (e) { errors.push('Settings: ' + e); });
          settings = S.defaultSettings();
        }
      } else settings = S.defaultSettings();
      var rawSched = await api.loadSyncedData(K.sched);
      var parsedC = parseJsonSafe(rawSched, 'Scheduler state', errors);
      var nextSched = parsedC.present && parsedC.value && U.isPlainObject(parsedC.value)
        ? { lastRuns: U.isPlainObject(parsedC.value.lastRuns) ? parsedC.value.lastRuns : {} }
        : S.emptySchedState();
      if (parsedC.present && parsedC.value && parsedC.value.lastLogicalDay) nextSched.lastLogicalDay = parsedC.value.lastLogicalDay;
      // Mutate in place: the scheduler keeps a reference to this object.
      Object.keys(schedState).forEach(function (k) { delete schedState[k]; });
      Object.keys(nextSched).forEach(function (k) { schedState[k] = nextSched[k]; });
      var size = checkSize();
      if (size.ok === false) errors.push(size.error);
      return { doc: doc, settings: settings, schedState: schedState, errors: errors.slice(), warnings: warnings.slice(), corrupt: corrupt };
    }

    function importData(registries, data) {
      var parsed = data;
      if (typeof data === 'string') {
        try {
          parsed = JSON.parse(data);
        } catch (e) {
          return { ok: false, errors: ['Import data is not valid JSON: ' + errText(e)], imported: [], skipped: [] };
        }
      }
      if (parsed === null || parsed === undefined) {
        return { ok: false, errors: ['Import data is empty'], imported: [], skipped: [] };
      }
      var skipped = [];
      var rulesToAdd = [];
      var settingsToApply = null;
      if (Array.isArray(parsed)) {
        var mig = migrateV1(parsed, registries);
        if (!mig.ok) return { ok: false, errors: [mig.error], imported: [], skipped: [] };
        rulesToAdd = mig.rules;
        skipped = mig.skipped;
      } else if (U.isPlainObject(parsed)) {
        if (parsed.schemaVersion !== S.SCHEMA_VERSION) {
          return { ok: false, errors: ['Unsupported schemaVersion: ' + String(parsed.schemaVersion) + ' (expected ' + S.SCHEMA_VERSION + ')'], imported: [], skipped: [] };
        }
        if (!Array.isArray(parsed.rules)) {
          return { ok: false, errors: ['Import payload has no rules array'], imported: [], skipped: [] };
        }
        parsed.rules.forEach(function (r, index) {
          var v = SpA.validate.rule(r, registries);
          if (!v.ok) {
            skipped.push({ index: index, name: r && r.name, reason: v.errors.join('; ') });
            return;
          }
          rulesToAdd.push(v.rule);
        });
        if (parsed.settings !== undefined) {
          var vs = SpA.validate.settings(parsed.settings);
          if (vs.ok) settingsToApply = vs.settings;
          else skipped.push({ index: -1, name: 'settings', reason: vs.errors.join('; ') });
        }
      } else {
        return { ok: false, errors: ['Import payload must be a rule array or an export object'], imported: [], skipped: [] };
      }
      var existingIds = {};
      doc.rules.forEach(function (r) { existingIds[r.id] = true; });
      var now = nowFn();
      var imported = [];
      rulesToAdd.forEach(function (rule) {
        if (doc.rules.length >= S.LIMITS.maxRules) {
          skipped.push({ index: null, name: rule.name, reason: 'maximum number of automations reached (' + S.LIMITS.maxRules + ')' });
          return;
        }
        if (existingIds[rule.id]) {
          rule = U.clone(rule);
          rule.id = U.newId('r');
          while (existingIds[rule.id]) rule.id = U.newId('r');
        }
        existingIds[rule.id] = true;
        rule.meta.updatedAt = now;
        doc.rules.push(rule);
        imported.push(rule);
      });
      if (imported.length || rulesToAdd.length) markRulesDirty();
      if (settingsToApply) {
        settings = settingsToApply;
        markSettingsDirty();
      }
      return { ok: true, imported: U.clone(imported), skipped: skipped, settingsApplied: !!settingsToApply };
    }

    function markRulesDirty() {
      dirty.rules = true;
      scheduleFlush();
    }
    function markSettingsDirty() {
      dirty.settings = true;
      scheduleFlush();
    }
    function markSchedDirty() {
      dirty.sched = true;
      scheduleFlush();
    }

    function exportPayload() {
      return {
        schemaVersion: S.SCHEMA_VERSION,
        exportedAt: new Date(nowFn()).toISOString(),
        rules: U.clone(doc.rules),
        settings: U.clone(settings),
      };
    }

    return {
      load: load,
      importData: importData,
      exportPayload: exportPayload,
      getDoc: function () { return doc; },
      getSettings: function () { return settings; },
      getSchedState: function () { return schedState; },
      getErrors: function () { return errors.slice(); },
      getWarnings: function () { return warnings.slice(); },
      clearErrors: function () { errors = []; },
      hasCorrupt: function () { return corrupt; },
      markRulesDirty: markRulesDirty,
      markSettingsDirty: markSettingsDirty,
      markSchedDirty: markSchedDirty,
      flush: flush,
      saveNow: async function () {
        if (timer !== null) {
          clearT(timer);
          timer = null;
        }
        return flush();
      },
      sizeInfo: function () {
        var bytes = sizeOf(doc);
        return {
          bytes: bytes,
          maxBytes: S.LIMITS.maxBlobBytes,
          warnBytes: S.LIMITS.warnBlobBytes,
          warn: bytes > S.LIMITS.warnBlobBytes,
          over: bytes > S.LIMITS.maxBlobBytes,
        };
      },
      _debug: function () {
        return { dirty: U.clone(dirty), timer: timer, writeCount: writeCount };
      },
    };
  }

  function createHistory(opts) {
    opts = opts || {};
    var store = opts.storage;
    var key = opts.key || 'sp-automations:history';
    var nowFn = opts.now || function () { return Date.now(); };
    var maxRows = opts.maxRows || S.LIMITS.historyMax;
    var maxBytes = opts.maxBytes || 100000;
    var retentionMs = opts.retentionMs || 7 * 24 * 3600 * 1000;
    var entries = [];
    var loadErrors = [];

    function prune() {
      var now = nowFn();
      entries = entries.filter(function (e) {
        return e && typeof e.at === 'number' && now - e.at <= retentionMs;
      });
      if (entries.length > maxRows) entries = entries.slice(entries.length - maxRows);
      while (entries.length && U.bytes(JSON.stringify(entries)) > maxBytes) entries.shift();
    }

    function persist() {
      if (!store) return;
      try {
        store.setItem(key, JSON.stringify(entries));
      } catch (e) {
        loadErrors.push('Failed to persist history: ' + errText(e));
      }
    }

    function load() {
      entries = [];
      loadErrors = [];
      if (!store) return { entries: [], errors: [] };
      var raw = store.getItem(key);
      if (!raw) return { entries: [], errors: [] };
      try {
        var parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error('not an array');
        entries = parsed;
      } catch (e) {
        entries = [];
        loadErrors.push('Run history was corrupted and has been reset');
        persist();
      }
      prune();
      return { entries: entries.slice(), errors: loadErrors.slice() };
    }

    function add(entry) {
      var copy = U.clone(entry);
      if (!copy.id) copy.id = U.newId('h');
      if (!copy.at) copy.at = nowFn();
      entries.push(copy);
      prune();
      persist();
      return copy;
    }

    return {
      load: load,
      add: add,
      prune: prune,
      list: function (filter) {
        filter = filter || {};
        var rows = [];
        entries.forEach(function (e, i) {
          if (filter.automationId && e.automationId !== filter.automationId) return;
          rows.push({ e: e, i: i });
        });
        rows.sort(function (a, b) {
          return b.e.at - a.e.at || b.i - a.i;
        });
        var limit = filter.limit || 100;
        return U.clone(rows.slice(0, limit).map(function (r) { return r.e; }));
      },
      get: function (id) {
        var found = entries.find(function (e) { return e.id === id; });
        return found ? U.clone(found) : null;
      },
      clear: function () {
        entries = [];
        persist();
      },
      errors: function () {
        return loadErrors.slice();
      },
      size: function () {
        return entries.length;
      },
    };
  }

  SpA.storage = {
    KEY_DEFAULTS: K,
    migrateV1: migrateV1,
    create: createStorage,
  };
  SpA.history = {
    create: createHistory,
  };
})(SpA);
