(function (SpA) {
  'use strict';

  var SCHEMA_VERSION = 2;
  var STORAGE_KEYS = { rules: 'rules', settings: 'settings', sched: 'sched-state' };

  var LIMITS = {
    maxRules: 100,
    maxConditions: 10,
    maxActions: 15,
    maxString: 200,
    maxRegex: 128,
    maxPerMinute: 120,
    defaultPerMinute: 20,
    maxBlobBytes: 262144,
    warnBlobBytes: 196608,
    historyMax: 500,
  };

  var OUTCOMES = ['ok', 'error', 'noop', 'nomatch', 'dry', 'no-snapshot'];

  function emptyDoc() {
    return { schemaVersion: SCHEMA_VERSION, rules: [] };
  }

  function defaultSettings() {
    return { language: 'en', catchUp: false, actionLog: false };
  }

  function emptySchedState() {
    return { lastRuns: {} };
  }

  function defaultMeta(now) {
    return {
      createdAt: now || 0,
      updatedAt: now || 0,
      runCount: 0,
      lastRunAt: 0,
      lastOutcome: 'nomatch',
      errorCount: 0,
    };
  }

  function newRule(now, over) {
    var base = {
      id: SpA.util.newId('r'),
      name: 'New automation',
      isEnabled: true,
      trigger: { type: 'task.created', params: { scope: 'any' } },
      conditions: { combinator: 'all', items: [] },
      actions: [],
      options: { onError: 'continue', maxPerMinute: LIMITS.defaultPerMinute },
      meta: defaultMeta(now),
    };
    return Object.assign(base, over ? SpA.util.clone(over) : {});
  }

  SpA.schema = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    STORAGE_KEYS: STORAGE_KEYS,
    LIMITS: LIMITS,
    OUTCOMES: OUTCOMES,
    emptyDoc: emptyDoc,
    defaultSettings: defaultSettings,
    emptySchedState: emptySchedState,
    defaultMeta: defaultMeta,
    newRule: newRule,
  };
})(SpA);
