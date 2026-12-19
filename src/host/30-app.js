(function (SpA) {
  'use strict';

  var U = SpA.util;
  var S = SpA.schema;

  function start(plugin, env) {
    env = env || {};
    var api = plugin;
    var now = env.now || function () { return Date.now(); };
    var localStorageLike = env.localStorage || (typeof localStorage !== 'undefined' ? localStorage : null);
    var idb = env.indexedDB || (typeof indexedDB !== 'undefined' ? indexedDB : null);
    var logs = [];

    function logInfo(m) {
      logs.push(String(m));
      if (api.log && typeof api.log.info === 'function') api.log.info('[sp-automations] ' + m);
      else if (typeof console !== 'undefined') console.log('[sp-automations] ' + m);
    }
    function logErr(m, e) {
      logs.push(String(m) + (e ? ' ' + (e.message || e) : ''));
      if (typeof console !== 'undefined') console.error('[sp-automations] ' + m, e || '');
    }

    var history = SpA.history.create({ storage: localStorageLike, now: now });
    var historyLoad = history.load();
    if (historyLoad.errors && historyLoad.errors.length) historyLoad.errors.forEach(function (e) { logErr(e); });

    var folders = SpA.folders.createManager(idb);
    var snapshot = SpA.snapshot.create();
    var regs = { triggers: SpA.triggers, conditions: SpA.conditions, actions: SpA.actions };

    var storage = SpA.storage.create({
      api: api,
      now: now,
      onError: function (msg) {
        logErr(msg);
      },
    });

    var activeContext = null;
    var todayLogical = U.dateStr(now());
    var ready = false;
    var actionHookRegistered = false;
    var actionLog = { seen: [], counts: {} };
    var registeredShortcuts = {};
    var debounceTimers = {};

    function actionType(payload) {
      return payload && payload.action && typeof payload.action.type === 'string' ? payload.action.type : null;
    }

    function ensureActionHook() {
      if (actionHookRegistered) return;
      if (typeof api.registerHook !== 'function') return;
      actionHookRegistered = true;
      api.registerHook('action', function (payload) {
        var t = actionType(payload);
        if (!t) return;
        if (!storage.getSettings().actionLog) return;
        if (actionLog.seen.indexOf(t) === -1) {
          if (actionLog.seen.length < 50) actionLog.seen.push(t);
        }
        actionLog.counts[t] = (actionLog.counts[t] || 0) + 1;
      });
    }

    var engine = SpA.engine.create({
      api: api,
      folders: folders,
      snapshot: snapshot,
      history: history,
      now: now,
      todayStr: function () { return todayLogical; },
      getRules: function () { return storage.getDoc().rules; },
      onChange: function () { storage.markRulesDirty(); },
      onAutoDisable: function (rule, count) {
        logErr('Automation auto-disabled after ' + count + ' rate-limit violations: ' + rule.name);
        if (typeof api.showSnack === 'function') {
          api.showSnack({ msg: 'Automation auto-disabled: ' + rule.name, type: 'ERROR' });
        }
      },
      getWorkContext: function () { return activeContext; },
    });

    var scheduler = SpA.scheduler.create({
      now: now,
      state: storage.getSchedState(),
      getDayContext: function () { return { todayStr: todayLogical, startOfNextDayDiffMs: 0 }; },
      onTrigger: function (ev) { return engine.processEvent(ev); },
      onError: function (e) { logErr('Scheduler trigger failed', e); },
      onStateChange: function () { storage.markSchedDirty(); },
      setTimeout: env.setTimeout,
      clearTimeout: env.clearTimeout,
    });

    function registerShortcut(rule) {
      if (typeof api.registerShortcut !== 'function') return;
      var id = 'sp-automations:' + rule.id;
      api.registerShortcut({
        id: id,
        label: rule.name,
        onExec: function () {
          (async function () {
            var task = null;
            try {
              if (typeof api.getFocusedTask === 'function') task = await api.getFocusedTask();
              if (!task && typeof api.getSelectedTask === 'function') task = await api.getSelectedTask();
            } catch (e) {
              logErr('Shortcut task lookup failed', e);
            }
            var res = await engine.runManual(rule.id, { mode: 'run', targetTask: task || null, source: 'shortcut' });
            if (!res.ok && typeof api.showSnack === 'function') {
              api.showSnack({ msg: res.error || 'Shortcut run failed', type: 'ERROR' });
            }
          })().catch(function (e) { logErr('Shortcut run failed', e); });
        },
      });
      registeredShortcuts[id] = true;
    }

    function syncShortcuts() {
      if (typeof api.registerShortcut !== 'function') return;
      var rules = storage.getDoc().rules || [];
      var desired = {};
      rules.forEach(function (r) {
        if (r && r.trigger && r.trigger.type === 'shortcut.run' && r.id) desired['sp-automations:' + r.id] = r;
      });
      Object.keys(registeredShortcuts).forEach(function (id) {
        if (!desired[id]) {
          try {
            if (typeof api.unregisterShortcut === 'function') api.unregisterShortcut(id);
          } catch (e) {
            logErr('Shortcut unregister failed', e);
          }
          delete registeredShortcuts[id];
        }
      });
      Object.keys(desired).forEach(function (id) {
        var rule = desired[id];
        if (registeredShortcuts[id]) {
          try {
            if (typeof api.unregisterShortcut === 'function') api.unregisterShortcut(id);
          } catch (e) {
            logErr('Shortcut reload failed', e);
          }
        }
        registerShortcut(rule);
      });
    }

    function debounce(name, ms, fn) {
      if (debounceTimers[name]) clearTimeout(debounceTimers[name]);
      debounceTimers[name] = setTimeout(function () {
        delete debounceTimers[name];
        Promise.resolve()
          .then(fn)
          .catch(function (e) { logErr('Debounced task failed: ' + name, e); });
      }, ms);
    }

    function refreshFolders() {
      return folders.refresh(now()).catch(function (e) {
        logErr('Folder refresh failed', e);
      });
    }

    async function refreshSnapshot() {
      try {
        var tasks = await api.getTasks();
        snapshot.load(tasks || []);
      } catch (e) {
        logErr('Task snapshot refresh failed', e);
      }
    }

    async function init() {
      var loaded = await storage.load(regs);
      loaded.errors.forEach(function (e) { logErr(e); });
      loaded.warnings.forEach(function (w) { logInfo('warning: ' + w); });
      if (typeof api.getDayContext === 'function') {
        try {
          var dc = await api.getDayContext();
          if (dc && dc.todayStr) todayLogical = dc.todayStr;
        } catch (e) {
          logErr('getDayContext failed; using local date', e);
        }
      }
      if (typeof api.getActiveWorkContext === 'function') {
        try {
          activeContext = await api.getActiveWorkContext();
        } catch (e) {
          logErr('getActiveWorkContext failed', e);
        }
      }
      await refreshFolders();
      await refreshSnapshot();
      if (storage.getSettings().actionLog) ensureActionHook();
      scheduler.setRules(storage.getDoc().rules);
      scheduler.start();
      syncShortcuts();
      ready = true;
    }

    async function reloadAfterSync() {
      var loaded = await storage.load(regs);
      if (loaded.errors && loaded.errors.length) loaded.errors.forEach(function (e) { logErr(e); });
      await refreshFolders();
      await refreshSnapshot();
      if (storage.getSettings().actionLog) ensureActionHook();
      scheduler.setRules(storage.getDoc().rules);
      syncShortcuts();
    }

    function forwardHook(hook, payload) {
      if (!ready) return;
      engine.ingestHook(hook, payload).catch(function (e) {
        logErr('Hook processing failed: ' + hook, e);
      });
    }

    // --- Hook registration ---
    ['taskCreated', 'taskComplete', 'taskUpdate', 'taskDelete'].forEach(function (hook) {
      api.registerHook(hook, function (payload) {
        forwardHook(hook, payload);
      });
    });
    api.registerHook('currentTaskChange', function (payload) { forwardHook('currentTaskChange', payload); });
    api.registerHook('projectListUpdate', function (payload) { forwardHook('projectListUpdate', payload); });
    api.registerHook('workContextChange', function (payload) {
      activeContext = payload || null;
      forwardHook('workContextChange', payload);
    });
    api.registerHook('dayChange', function (payload) {
      if (payload && payload.todayStr) todayLogical = payload.todayStr;
      forwardHook('dayChange', payload);
    });
    api.registerHook('finishDay', function (payload) { forwardHook('finishDay', payload); });
    api.registerHook('persistedDataChanged', function () {
      if (!ready) return;
      reloadAfterSync().catch(function (e) { logErr('Reload after sync failed', e); });
    });
    api.registerHook('dataChanged', function () {
      if (!ready) return;
      debounce('dataChanged', 500, function () { return refreshFolders(); });
    });

    if (typeof api.registerHeaderButton === 'function') {
      api.registerHeaderButton({
        label: 'Sp-Automations',
        icon: 'auto_awesome',
        onClick: function () {
          if (typeof api.showIndexHtmlAsView === 'function') api.showIndexHtmlAsView();
        },
      });
    }

    // --- Command handlers ---
    function findRule(id) {
      return (storage.getDoc().rules || []).find(function (r) { return r.id === id; });
    }
    function findRuleIndex(id) {
      return (storage.getDoc().rules || []).findIndex(function (r) { return r.id === id; });
    }

    var handlers = {
      'automations:get': async function () {
        return {
          ok: true,
          automations: U.clone(storage.getDoc().rules),
          settings: U.clone(storage.getSettings()),
          errors: storage.getErrors(),
          warnings: storage.getWarnings(),
          corrupt: storage.hasCorrupt(),
        };
      },
      'automations:save': async function (p) {
        var v = SpA.validate.rule(p.automation, regs);
        if (!v.ok) return { ok: false, errors: v.errors };
        var hasIrreversible = v.irreversible.length > 0;
        if (hasIrreversible && p.confirmIrreversible !== true) {
          return {
            ok: false,
            code: 'IRREVERSIBLE_ACTIONS',
            errors: ['This automation contains irreversible actions (' + v.irreversible.map(function (i) { return p.automation.actions[i].type; }).join(', ') + '). Confirm to save.'],
            irreversible: v.irreversible.map(function (i) { return p.automation.actions[i].type; }),
          };
        }
        var rule = v.rule;
        var rules = storage.getDoc().rules;
        var idx = findRuleIndex(rule.id);
        var nowMs = now();
        if (idx === -1) {
          if (rules.length >= S.LIMITS.maxRules) return { ok: false, errors: ['Maximum number of automations reached (' + S.LIMITS.maxRules + ')'] };
          rule.meta = Object.assign(S.defaultMeta(nowMs), { createdAt: rule.meta.createdAt || nowMs, updatedAt: nowMs, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 });
          rules.push(rule);
        } else {
          rule.meta = Object.assign({}, rules[idx].meta, { createdAt: rules[idx].meta.createdAt || nowMs, updatedAt: nowMs });
          rules[idx] = rule;
        }
        storage.markRulesDirty();
        var saved = await storage.saveNow();
        scheduler.setRules(storage.getDoc().rules);
        syncShortcuts();
        if (!saved.ok) return { ok: false, errors: saved.results.filter(function (r) { return !r.ok; }).map(function (r) { return r.error; }) };
        return { ok: true, automation: U.clone(rule) };
      },
      'automations:delete': async function (p) {
        var idx = findRuleIndex(p.id);
        if (idx === -1) return { ok: false, error: 'Automation not found: ' + p.id };
        storage.getDoc().rules.splice(idx, 1);
        storage.markRulesDirty();
        var saved = await storage.saveNow();
        scheduler.setRules(storage.getDoc().rules);
        syncShortcuts();
        if (!saved.ok) return { ok: false, errors: saved.results.filter(function (r) { return !r.ok; }).map(function (r) { return r.error; }) };
        return { ok: true, deleted: p.id };
      },
      'automations:duplicate': async function (p) {
        var source = findRule(p.id);
        if (!source) return { ok: false, error: 'Automation not found: ' + p.id };
        var rules = storage.getDoc().rules;
        if (rules.length >= S.LIMITS.maxRules) return { ok: false, error: 'Maximum number of automations reached (' + S.LIMITS.maxRules + ')' };
        var copy = U.clone(source);
        copy.id = U.newId('r');
        while (findRule(copy.id)) copy.id = U.newId('r');
        copy.name = (source.name + ' (copy)').slice(0, 80);
        var nowMs = now();
        copy.meta = Object.assign(S.defaultMeta(nowMs), { createdAt: nowMs, updatedAt: nowMs });
        rules.push(copy);
        storage.markRulesDirty();
        var saved = await storage.saveNow();
        scheduler.setRules(rules);
        syncShortcuts();
        if (!saved.ok) return { ok: false, errors: saved.results.filter(function (r) { return !r.ok; }).map(function (r) { return r.error; }) };
        return { ok: true, automation: U.clone(copy) };
      },
      'automations:toggle': async function (p) {
        var rule = findRule(p.id);
        if (!rule) return { ok: false, error: 'Automation not found: ' + p.id };
        rule.isEnabled = p.isEnabled;
        rule.meta.updatedAt = now();
        storage.markRulesDirty();
        var saved = await storage.saveNow();
        scheduler.setRules(storage.getDoc().rules);
        syncShortcuts();
        if (!saved.ok) return { ok: false, errors: saved.results.filter(function (r) { return !r.ok; }).map(function (r) { return r.error; }) };
        return { ok: true, id: p.id, isEnabled: rule.isEnabled };
      },
      'automations:run': async function (p) {
        var rule = findRule(p.id);
        if (!rule) return { ok: false, error: 'Automation not found: ' + p.id };
        var target = null;
        if (p.targetTaskId) {
          try {
            var tasks = await api.getTasks();
            target = (tasks || []).find(function (t) { return t.id === p.targetTaskId; }) || null;
          } catch (e) {
            logErr('Target task lookup failed', e);
          }
          if (!target) return { ok: false, error: 'Target task not found: ' + p.targetTaskId };
        }
        return await engine.runManual(p.id, { mode: p.mode || 'run', targetTask: target, source: 'manual' });
      },
      'history:get': async function (p) {
        return { ok: true, entries: history.list({ automationId: p.automationId, limit: p.limit }), errors: history.errors() };
      },
      'history:clear': async function () {
        history.clear();
        return { ok: true };
      },
      'history:rerun': async function (p) {
        var entry = history.get(p.entryId);
        if (!entry) return { ok: false, error: 'History entry not found: ' + p.entryId };
        var rule = findRule(entry.automationId);
        if (!rule) return { ok: false, error: 'Automation no longer exists: ' + entry.automationId };
        var target = null;
        if (entry.taskId) {
          try {
            var tasks = await api.getTasks();
            target = (tasks || []).find(function (t) { return t.id === entry.taskId; }) || null;
          } catch (e) {
            logErr('Rerun task lookup failed', e);
          }
        }
        return await engine.runManual(entry.automationId, { mode: 'run', targetTask: target, source: 'manual' });
      },
      'diag:get': async function () {
        return {
          ok: true,
          version: '1.0.0',
          rulesCount: storage.getDoc().rules.length,
          folders: folders.status(),
          foldersList: folders.list(),
          storageErrors: storage.getErrors(),
          warnings: storage.getWarnings(),
          historyErrors: history.errors(),
          actionLog: { enabled: !!storage.getSettings().actionLog, seen: actionLog.seen.slice() },
          settings: U.clone(storage.getSettings()),
          scheduler: { active: scheduler.isActive(), next: scheduler.nextDue ? scheduler.nextDue() : [] },
        };
      },
      'diag:actionlog': async function (p) {
        storage.getSettings().actionLog = p.enabled;
        storage.markSettingsDirty();
        if (p.enabled) ensureActionHook();
        await storage.saveNow();
        return { ok: true, enabled: p.enabled, seen: actionLog.seen.slice() };
      },
      'folders:get': async function () {
        await refreshFolders();
        return { ok: true, folders: folders.list(), status: folders.status() };
      },
      'templates:list': async function () {
        return { ok: true, templates: SpA.templateLib.list() };
      },
      'templates:instantiate': async function (p) {
        try {
          var rule = SpA.templateLib.instantiate(p.templateId, {
            folders: folders.get(),
            now: now(),
          });
          return { ok: true, automation: U.clone(rule) };
        } catch (e) {
          return { ok: false, error: e && e.message ? e.message : String(e) };
        }
      },
      'storage:export': async function () {
        return { ok: true, payload: storage.exportPayload() };
      },
      'storage:import': async function (p) {
        var res = storage.importData(regs, p.data);
        if (!res.ok) return res;
        await storage.saveNow();
        scheduler.setRules(storage.getDoc().rules);
        syncShortcuts();
        return {
          ok: true,
          imported: res.imported.length,
          skipped: res.skipped,
          settingsApplied: res.settingsApplied,
          importedIds: res.imported.map(function (r) { return r.id; }),
          errors: storage.getErrors(),
        };
      },
      'download:export': async function (p) {
        if (typeof api.downloadFile !== 'function') return { ok: false, error: 'downloadFile is not available' };
        await api.downloadFile(p.filename, p.data);
        return { ok: true, filename: p.filename };
      },
      'shortcuts:register': async function (p) {
        var rule = findRule(p.automationId);
        if (!rule) return { ok: false, error: 'Automation not found: ' + p.automationId };
        syncShortcuts();
        return { ok: true, id: 'sp-automations:' + rule.id };
      },
      'shortcuts:unregister': async function (p) {
        try {
          if (typeof api.unregisterShortcut === 'function') api.unregisterShortcut(p.id);
          delete registeredShortcuts[p.id];
          return { ok: true, id: p.id };
        } catch (e) {
          return { ok: false, error: e && e.message ? e.message : String(e) };
        }
      },
    };

    var router = SpA.messaging.createRouter(handlers);

    if (typeof api.onMessage === 'function') {
      api.onMessage(function (message) {
        return router.handle(message).catch(function (e) {
          var msg = e && e.message ? e.message : String(e);
          logErr('Message failed: ' + msg);
          throw new Error(msg);
        });
      });
    }

    var initPromise = null;
    function runInit() {
      if (!initPromise) {
        initPromise = init().catch(function (e) {
          logErr('Initialization failed', e);
          initPromise = null;
          throw e;
        });
      }
      return initPromise;
    }

    if (typeof api.onReady === 'function') {
      api.onReady(function () {
        return runInit();
      });
    }

    function stop() {
      ready = false;
      try {
        scheduler.stop();
      } catch (e) {
        logErr('Scheduler stop failed', e);
      }
      Object.keys(debounceTimers).forEach(function (k) {
        try {
          clearTimeout(debounceTimers[k]);
        } catch (e) {
          logErr('Timer cleanup failed', e);
        }
        delete debounceTimers[k];
      });
      if (typeof api.unregisterShortcut === 'function') {
        Object.keys(registeredShortcuts).forEach(function (id) {
          try {
            api.unregisterShortcut(id);
          } catch (e) {
            logErr('Shortcut cleanup failed', e);
          }
        });
      }
      registeredShortcuts = {};
    }

    if (typeof api.onUnload === 'function') {
      api.onUnload(function () {
        try {
          stop();
        } catch (e) {
          logErr('Teardown failed', e);
        }
      });
    }

    return {
      _internal: {
        storage: storage,
        folders: folders,
        snapshot: snapshot,
        engine: engine,
        scheduler: scheduler,
        history: history,
        router: router,
        logs: logs,
        actionLog: actionLog,
        isReady: function () { return ready; },
      },
      stop: stop,
    };
  }

  SpA.app = { start: start };
})(SpA);
