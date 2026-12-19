(function (SpA) {
  'use strict';

  var U = SpA.util;
  var S = SpA.schema;
  var T = SpA.templates;

  var ECHO_TTL_MS = 3000;
  var MAX_DEPTH = 5;
  var GLOBAL_RATE_MAX = 120;

  function create(opts) {
    opts = opts || {};
    var api = opts.api;
    if (!api) throw new Error('engine.create requires api');
    var nowFn = opts.now || function () { return Date.now(); };
    var todayFn = opts.todayStr || function () { return U.dateStr(nowFn()); };
    var snapshot = opts.snapshot || null;
    var folders = opts.folders || null;
    var history = opts.history || null;
    var getRules = opts.getRules || function () { return []; };
    var onChange = opts.onChange || function () {};
    var onAutoDisable = opts.onAutoDisable || function () {};
    var getWorkContext = opts.getWorkContext || function () { return null; };
    var queue = Promise.resolve();

    var echoes = [];
    var chainDepth = {};
    var pendingDepth = {};
    var runTimes = {};
    var violations = {};
    var globalRuns = [];
    var currentDepth = 0;

    function noteEcho(kind, taskId, fields) {
      if (!taskId) return;
      echoes.push({ kind: kind, taskId: taskId, fields: Array.isArray(fields) ? fields : [], at: nowFn() + ECHO_TTL_MS });
      if (echoes.length > 500) echoes.shift();
    }

    function consumeEcho(ev) {
      var now = nowFn();
      echoes = echoes.filter(function (e) { return e.at >= now; });
      var kind = ev.kind === 'task.updated' ? 'task.update' : ev.kind === 'task.created' ? 'task.create' : ev.kind === 'task.deleted' ? 'task.delete' : null;
      if (!kind) return false;
      var taskId = ev.task ? ev.task.id : ev.taskId;
      for (var i = 0; i < echoes.length; i++) {
        var e = echoes[i];
        if (e.kind !== kind || e.taskId !== taskId) continue;
        if (kind === 'task.update' && e.fields.length) {
          var reported = ev.changes && Object.keys(ev.changes).length ? Object.keys(ev.changes) : ev.changedFields || [];
          var overlap = e.fields.some(function (f) { return reported.indexOf(f) !== -1; });
          if (!overlap) continue;
        }
        echoes.splice(i, 1);
        if (taskId) delete pendingDepth[taskId];
        return true;
      }
      return false;
    }

    function wrapApi() {
      var overrides = {
        updateTask: function (id, updates, o) {
          noteEcho('task.update', id, Object.keys(updates || {}));
          pendingDepth[id] = Math.max(pendingDepth[id] || 0, currentDepth + 1);
          return api.updateTask(id, updates, o);
        },
        addTask: async function (data) {
          var id = await api.addTask(data);
          noteEcho('task.create', id, []);
          pendingDepth[id] = Math.max(pendingDepth[id] || 0, currentDepth + 1);
          return id;
        },
        deleteTask: async function (id) {
          noteEcho('task.delete', id, []);
          pendingDepth[id] = Math.max(pendingDepth[id] || 0, currentDepth + 1);
          return api.deleteTask(id);
        },
      };
      return new Proxy(api, {
        get: function (target, prop) {
          if (U.hasOwn(overrides, prop)) return overrides[prop];
          var v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      });
    }
    var wrappedApi = wrapApi();

    function serialize(fn) {
      var p = queue.then(fn, fn);
      queue = p.then(function () {}, function () {});
      return p;
    }

    async function buildLookups() {
      var projects = [];
      var tags = [];
      try {
        projects = (await api.getAllProjects()) || [];
      } catch (e) {
        projects = [];
      }
      try {
        tags = (await api.getAllTags()) || [];
      } catch (e) {
        tags = [];
      }
      var pMap = {};
      projects.forEach(function (p) { if (p && p.id) pMap[p.id] = p.title || p.id; });
      var tMap = {};
      tags.forEach(function (t) { if (t && t.id) tMap[t.id] = t.title || t.id; });
      var fIndex = folders && folders.get ? folders.get() : null;
      return {
        projectTitle: function (id) { return pMap[id] || null; },
        tagTitle: function (id) { return tMap[id] || null; },
        folderName: function (id) { return fIndex && fIndex.folderName ? fIndex.folderName(id) : null; },
        projects: projects,
        tags: tags,
      };
    }

    function folderNameForProject(lookups, projectId) {
      var fIndex = folders && folders.get ? folders.get() : null;
      if (!fIndex || !projectId) return '';
      var chain = fIndex.ancestorsOfProject(projectId);
      if (!chain.length) return '';
      return fIndex.folderName(chain[chain.length - 1]) || '';
    }

    function buildVars(rule, event, task, lookups, now, todayStr) {
      var projectId = task && task.projectId;
      var projectTitle = projectId ? lookups.projectTitle(projectId) : null;
      if (event && event.project && event.project.title) projectTitle = event.project.title;
      var folderName = folderNameForProject(lookups, projectId);
      var d = new Date(now);
      return {
        task: task
          ? {
              title: task.title || '',
              notes: task.notes || '',
              id: task.id || '',
              dueDay: task.dueDay || '',
              project: { title: projectTitle || '' },
              folder: { name: folderName || '' },
            }
          : { title: '', notes: '', id: '', dueDay: '', project: { title: '' }, folder: { name: '' } },
        project: { title: projectTitle || '' },
        folder: { name: folderName || '' },
        tag: { title: event && event.tag ? lookups.tagTitle(event.tag) || event.tag : '' },
        today: todayStr,
        now: todayStr + ' ' + U.timeStr(now),
        time: U.timeStr(now),
        trigger: { type: rule.trigger.type },
        rule: { name: rule.name },
      };
    }

    function rateLimitCheck(rule, now) {
      var win = 60000;
      var max = (rule.options && rule.options.maxPerMinute) || S.LIMITS.defaultPerMinute;
      var arr = (runTimes[rule.id] || []).filter(function (t) { return t > now - win; });
      runTimes[rule.id] = arr;
      var globalArr = globalRuns.filter(function (t) { return t > now - win; });
      globalRuns = globalArr;
      if (arr.length >= max) {
        var vs = (violations[rule.id] || []).filter(function (t) { return t > now - win; });
        vs.push(now);
        violations[rule.id] = vs;
        if (vs.length >= 3) {
          rule.isEnabled = false;
          onAutoDisable(rule, vs.length);
          onChange();
          return { blocked: true, autoDisabled: true, error: 'Auto-disabled: rate limit exceeded (' + vs.length + ' violations in 60s)' };
        }
        return { blocked: true, error: 'Rate limit exceeded for automation (' + max + '/min)' };
      }
      if (globalArr.length >= GLOBAL_RATE_MAX) {
        return { blocked: true, error: 'Global rate limit exceeded (' + GLOBAL_RATE_MAX + '/min)' };
      }
      arr.push(now);
      globalArr.push(now);
      runTimes[rule.id] = arr;
      globalRuns = globalArr;
      return { blocked: false };
    }

    function addHistory(entry) {
      if (!history || typeof history.add !== 'function') return entry;
      try {
        var r = history.add(entry);
        return r;
      } catch (e) {
        return entry;
      }
    }

    function updateMeta(rule, outcome, now, error) {
      var meta = rule.meta || (rule.meta = S.defaultMeta(now));
      meta.lastRunAt = now;
      meta.lastOutcome = outcome;
      if (outcome !== 'dry') meta.runCount = (meta.runCount || 0) + 1;
      if (outcome === 'error') meta.errorCount = (meta.errorCount || 0) + 1;
      meta.updatedAt = now;
    }

    async function executeActions(rule, event, lookups, dry) {
      var now = nowFn();
      var todayStr = todayFn();
      var results = [];
      var actions = rule.actions || [];
      var currentTask = event && event.task ? U.clone(event.task) : null;
      var anyError = false;
      var anyOk = false;
      for (var i = 0; i < actions.length; i++) {
        var action = actions[i];
        var ctx = {
          api: wrappedApi,
          task: currentTask ? U.clone(currentTask) : null,
          event: event,
          previous: event ? event.previous : null,
          rule: rule,
          folders: folders && folders.get ? folders.get() : null,
          now: nowFn(),
          todayStr: todayFn(),
          vars: buildVars(rule, event, currentTask, lookups, nowFn(), todayFn()),
          lookups: lookups,
          dry: !!dry,
        };
        var res;
        try {
          res = await SpA.actions.execute(action, ctx, dry ? { preview: true } : null);
        } catch (e) {
          res = { outcome: 'error', type: action.type, detail: e && e.message ? e.message : String(e), error: true };
        }
        if (ctx.task) currentTask = ctx.task;
        var item = { type: action.type, outcome: res.outcome, detail: res.detail || '' };
        if (res.partial) {
          item.partial = true;
          item.remaining = res.remaining || 0;
        }
        if (res.error || res.outcome === 'error') {
          item.error = true;
          anyError = true;
        } else if (res.outcome === 'dry') {
          anyOk = true;
        } else if (res.outcome === 'ok') {
          anyOk = true;
        }
        results.push(item);
        if (item.error && rule.options && rule.options.onError === 'halt') break;
      }
      var outcome = anyError ? 'error' : anyOk ? 'ok' : 'noop';
      return { outcome: outcome, actions: results };
    }

    function currentLookupsFallback() {
      var fIndex = folders && folders.get ? folders.get() : null;
      return {
        projectTitle: function () { return null; },
        tagTitle: function () { return null; },
        folderName: function (id) { return fIndex && fIndex.folderName ? fIndex.folderName(id) : null; },
      };
    }

    async function processEventInternal(ev) {
      var runs = [];
      if (!ev) return runs;
      var now = nowFn();
      if (ev.kind === 'task.updated' || ev.kind === 'task.created' || ev.kind === 'task.deleted') {
        if (consumeEcho(ev)) return runs;
      }
      var taskId = ev.task ? ev.task.id : ev.taskId;
      var depth = ev.depth;
      if (depth === undefined) depth = taskId && pendingDepth[taskId] ? pendingDepth[taskId] : 0;
      if (taskId && pendingDepth[taskId] > depth) depth = pendingDepth[taskId];
      if (taskId) delete pendingDepth[taskId];
      if (depth > MAX_DEPTH) {
        var depthRule = null;
        var allRules = getRules() || [];
        for (var di = 0; di < allRules.length; di++) {
          var dr = allRules[di];
          if (!dr || !dr.isEnabled) continue;
          var drEntry = SpA.triggers.get(dr.trigger && dr.trigger.type);
          if (!drEntry) continue;
          try {
            if (SpA.triggers.matches(dr.trigger, ev, { folders: folders && folders.get ? folders.get() : null })) { depthRule = dr; break; }
          } catch (e) {
            depthRule = null;
          }
        }
        if (!depthRule) depthRule = allRules[0] || null;
        var depthEntry = {
          id: U.newId('h'),
          at: now,
          automationId: depthRule ? depthRule.id : null,
          automationName: depthRule ? depthRule.name : '',
          trigger: ev.kind,
          mode: 'auto',
          outcome: 'error',
          durationMs: 0,
          actions: [],
          error: 'Chain depth limit exceeded (max ' + MAX_DEPTH + ')',
          eventKind: ev.kind,
        };
        await addHistory(depthEntry);
        return [{ skipped: 'depth', outcome: 'error' }];
      }
      var rules = (getRules() || []).slice();
      var lookups = null;
      for (var i = 0; i < rules.length; i++) {
        var rule = rules[i];
        var entry = SpA.triggers.get(rule.trigger && rule.trigger.type);
        if (!entry || !rule.isEnabled) continue;
        var matched = SpA.triggers.matches(rule.trigger, ev, { folders: folders && folders.get ? folders.get() : null });
        if (!matched) continue;
        if (entry.requiresSnapshot && ev.kind === 'task.deleted' && !ev.hasSnapshot) {
          var meta = rule.meta || (rule.meta = S.defaultMeta(now));
          meta.lastRunAt = now;
          meta.lastOutcome = 'no-snapshot';
          onChange();
          await addHistory({
            id: U.newId('h'),
            at: now,
            automationId: rule.id,
            automationName: rule.name,
            trigger: rule.trigger.type,
            mode: 'auto',
            outcome: 'no-snapshot',
            durationMs: 0,
            actions: [],
            error: 'Task was never seen, no snapshot available',
            eventKind: ev.kind,
          });
          runs.push({ ruleId: rule.id, outcome: 'no-snapshot' });
          continue;
        }
        if (!lookups) lookups = await buildLookups();
        var start = nowFn();
        var condCtx = {
          event: ev,
          task: ev.task || null,
          previous: ev.previous || null,
          project: ev.project || null,
          folders: folders && folders.get ? folders.get() : null,
          now: nowFn(),
          todayStr: todayFn(),
          workContext: getWorkContext ? getWorkContext() : null,
          api: wrappedApi,
          lookups: lookups,
        };
        var condRes = await SpA.conditions.evaluate(rule.conditions, condCtx);
        if (!condRes.ok && condRes.error) {
          var errorDetail = condRes.error;
          updateMeta(rule, 'error', now);
          onChange();
          await addHistory({
            id: U.newId('h'),
            at: now,
            automationId: rule.id,
            automationName: rule.name,
            trigger: rule.trigger.type,
            mode: 'auto',
            outcome: 'error',
            durationMs: nowFn() - start,
            actions: [],
            error: errorDetail,
            eventKind: ev.kind,
          });
          runs.push({ ruleId: rule.id, outcome: 'error', error: errorDetail });
          continue;
        }
        if (!condRes.ok) continue;

        var rate = rateLimitCheck(rule, now);
        if (rate.blocked) {
          updateMeta(rule, 'error', now);
          onChange();
          await addHistory({
            id: U.newId('h'),
            at: now,
            automationId: rule.id,
            automationName: rule.name,
            trigger: rule.trigger.type,
            mode: 'auto',
            outcome: 'error',
            durationMs: nowFn() - start,
            actions: [],
            error: rate.error,
            autoDisabled: !!rate.autoDisabled,
            eventKind: ev.kind,
          });
          runs.push({ ruleId: rule.id, outcome: 'error', error: rate.error, autoDisabled: !!rate.autoDisabled });
          continue;
        }
        currentDepth = depth;
        var execRes = await executeActions(rule, ev, lookups, false);
        currentDepth = 0;
        updateMeta(rule, execRes.outcome, nowFn());
        onChange();
        var firstError = execRes.actions.find(function (a) { return a.error; });
        var partialAction = execRes.actions.find(function (a) { return a.partial; });
        var histEntry = {
          id: U.newId('h'),
          at: now,
          automationId: rule.id,
          automationName: rule.name,
          trigger: rule.trigger.type,
          mode: 'auto',
          outcome: execRes.outcome,
          durationMs: nowFn() - start,
          actions: execRes.actions,
          error: firstError ? firstError.detail : undefined,
          partial: partialAction ? true : undefined,
          remaining: partialAction ? partialAction.remaining : undefined,
          eventKind: ev.kind,
          taskId: ev.task ? ev.task.id : ev.taskId || undefined,
        };
        await addHistory(histEntry);
        runs.push({ ruleId: rule.id, outcome: execRes.outcome, actions: execRes.actions, historyId: histEntry.id });
      }
      return runs;
    }

    function processEvent(ev) {
      return serialize(function () {
        return processEventInternal(ev);
      });
    }

    function ingestHook(hook, payload) {
      return serialize(async function () {
        var deps = {
          snapshot: snapshot,
          folders: folders && folders.get ? folders.get() : null,
          todayStr: todayFn(),
          now: nowFn(),
        };
        var events = SpA.routing.normalizeHook(hook, payload, deps);
        var allRuns = [];
        for (var i = 0; i < events.length; i++) {
          var runs = await processEventInternal(events[i]);
          runs.forEach(function (r) { allRuns.push(r); });
        }
        return allRuns;
      });
    }

    function needsTask(rule) {
      var trig = SpA.triggers.get(rule.trigger && rule.trigger.type);
      if (trig && trig.taskRequired) return true;
      var actions = rule.actions || [];
      for (var i = 0; i < actions.length; i++) {
        var ae = SpA.actions.get(actions[i].type);
        if (ae && ae.taskRequired) return true;
      }
      return false;
    }

    async function runManualInternal(automationId, options) {
      options = options || {};
      var mode = options.mode === 'dry' ? 'dry' : 'run';
      var rule = (getRules() || []).find(function (r) { return r.id === automationId; });
      if (!rule) return { ok: false, error: 'Automation not found: ' + automationId };
      var targetTask = options.targetTask || null;
      if (needsTask(rule) && !targetTask) {
        return { ok: false, error: 'This automation requires a task; choose a target task' };
      }
      var now = nowFn();
      var lookups = await buildLookups();
      var event = {
        kind: rule.trigger.type === 'manual.run' || rule.trigger.type === 'shortcut.run' ? rule.trigger.type : 'manual.run',
        source: options.source || 'manual',
        task: targetTask ? U.clone(targetTask) : null,
        manualRun: true,
      };
      var start = nowFn();
      var condCtx = {
        event: event,
        task: targetTask || null,
        previous: null,
        project: null,
        folders: folders && folders.get ? folders.get() : null,
        now: nowFn(),
        todayStr: todayFn(),
        workContext: getWorkContext ? getWorkContext() : null,
        api: wrappedApi,
        lookups: lookups,
      };
      var condRes = await SpA.conditions.evaluate(rule.conditions, condCtx);
      if (!condRes.ok && condRes.error) {
        updateMeta(rule, 'error', now);
        onChange();
        await addHistory({
          id: U.newId('h'),
          at: now,
          automationId: rule.id,
          automationName: rule.name,
          trigger: rule.trigger.type,
          mode: mode === 'dry' ? 'dry' : options.source === 'shortcut' ? 'shortcut' : 'manual',
          outcome: 'error',
          durationMs: nowFn() - start,
          actions: [],
          error: String(condRes.error),
          taskId: targetTask ? targetTask.id : undefined,
        });
        return { ok: false, error: String(condRes.error) };
      }
      if (!condRes.ok) {
        var nomatchMode = mode === 'dry' ? 'dry' : options.source === 'shortcut' ? 'shortcut' : 'manual';
        var nomatchReason = 'Conditions did not match';
        if (mode === 'dry') {
          var metaNomatch = rule.meta || (rule.meta = S.defaultMeta(now));
          metaNomatch.lastOutcome = 'nomatch';
          metaNomatch.lastRunAt = now;
        } else {
          var m2 = rule.meta || (rule.meta = S.defaultMeta(now));
          m2.lastRunAt = now;
          m2.lastOutcome = 'nomatch';
          m2.updatedAt = now;
        }
        onChange();
        var nomatchEntry = {
          id: U.newId('h'),
          at: now,
          automationId: rule.id,
          automationName: rule.name,
          trigger: rule.trigger.type,
          mode: nomatchMode,
          outcome: 'nomatch',
          durationMs: nowFn() - start,
          actions: [],
          error: nomatchReason,
          taskId: targetTask ? targetTask.id : undefined,
          skipped: 'conditions',
        };
        await addHistory(nomatchEntry);
        return { ok: true, outcome: 'nomatch', actions: [], historyId: nomatchEntry.id, skipped: 'conditions', reason: nomatchReason };
      }
      if (mode === 'run') {
        var rate = rateLimitCheck(rule, now);
        if (rate.blocked) {
          updateMeta(rule, 'error', now);
          onChange();
          await addHistory({
            id: U.newId('h'),
            at: now,
            automationId: rule.id,
            automationName: rule.name,
            trigger: rule.trigger.type,
            mode: options.source === 'shortcut' ? 'shortcut' : 'manual',
            outcome: 'error',
            durationMs: 0,
            actions: [],
            error: rate.error,
            autoDisabled: !!rate.autoDisabled,
          });
          return { ok: false, error: rate.error };
        }
      }
      var execRes = await executeActions(rule, event, lookups, mode === 'dry');
      if (mode === 'dry') {
        var metaDry = rule.meta || (rule.meta = S.defaultMeta(now));
        metaDry.lastOutcome = 'dry';
        metaDry.lastRunAt = now;
        onChange();
      } else {
        updateMeta(rule, execRes.outcome, now);
        onChange();
      }
      var firstError = execRes.actions.find(function (a) { return a.error; });
      var partialAction = execRes.actions.find(function (a) { return a.partial; });
      var hist = {
        id: U.newId('h'),
        at: now,
        automationId: rule.id,
        automationName: rule.name,
        trigger: rule.trigger.type,
        mode: mode === 'dry' ? 'dry' : options.source === 'shortcut' ? 'shortcut' : 'manual',
        outcome: mode === 'dry' ? 'dry' : execRes.outcome,
        durationMs: nowFn() - start,
        actions: execRes.actions,
        error: firstError ? firstError.detail : undefined,
        partial: partialAction ? true : undefined,
        remaining: partialAction ? partialAction.remaining : undefined,
        taskId: targetTask ? targetTask.id : undefined,
      };
      await addHistory(hist);
      return {
        ok: true,
        outcome: hist.outcome,
        actions: execRes.actions,
        historyId: hist.id,
        partial: !!partialAction,
        remaining: partialAction ? partialAction.remaining : 0,
      };
    }

    function runManual(automationId, options) {
      return serialize(function () {
        return runManualInternal(automationId, options);
      });
    }

    return {
      ingestHook: ingestHook,
      processEvent: processEvent,
      runManual: runManual,
      needsTask: needsTask,
      _state: function () {
        return { echoes: echoes.slice(), runTimes: U.clone(runTimes), violations: U.clone(violations) };
      },
      _resetGuards: function () {
        echoes = [];
        runTimes = {};
        violations = {};
        globalRuns = [];
        pendingDepth = {};
        chainDepth = {};
      },
    };
  }

  SpA.engine = {
    create: create,
    ECHO_TTL_MS: ECHO_TTL_MS,
    MAX_DEPTH: MAX_DEPTH,
    GLOBAL_RATE_MAX: GLOBAL_RATE_MAX,
  };
})(SpA);
