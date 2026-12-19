'use strict';

const assert = require('node:assert/strict');
const { loadHost, plain } = require('../harness');

const rule = (over = {}) => ({
  id: 'r_abc123',
  name: 'Test automation',
  isEnabled: true,
  trigger: { type: 'task.created', params: { scope: 'any' } },
  conditions: { combinator: 'all', items: [] },
  actions: [{ type: 'ui.snack', params: { message: 'Hi' } }],
  options: { onError: 'continue', maxPerMinute: 20 },
  meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
  ...over,
});

const fakeRegs = () => ({
  triggers: {
    get: (id) =>
      id === 'task.created'
        ? { id, params: { scope: { type: 'enum', values: ['any', 'root', 'subtask'], default: 'any' } } }
        : null,
  },
  conditions: {
    get: (id) => {
      if (id !== 'task.title') return null;
      return {
        id,
        params: {
          match: { type: 'enum', values: ['contains', 'regex'], default: 'contains' },
          value: { type: 'string', required: true },
        },
        customValidate: (p) => (p.match === 'regex' && !/^[a-z0-9]+$/.test(p.value) ? ['invalid regex'] : []),
      };
    },
  },
  actions: {
    get: (id) => {
      if (id === 'ui.snack') {
        return {
          id,
          params: {
            message: { type: 'string', required: true },
            snackType: { type: 'enum', values: ['SUCCESS', 'INFO', 'WARNING', 'ERROR'], default: 'SUCCESS' },
            repeat: { type: 'number', integer: true, min: 1, max: 5 },
            tags: { type: 'string[]', minItems: 1, maxItems: 3 },
            flags: { type: 'boolean' },
          },
        };
      }
      if (id === 'task.delete') return { id, params: {}, irreversible: true };
      return null;
    },
  },
});

module.exports = async function (t) {
  const SpA = loadHost();
  const V = SpA.validate;
  const S = SpA.schema;

  t.test('schema: empty doc shape', () => {
    assert.deepEqual(plain(S.emptyDoc()), { schemaVersion: 2, rules: [] });
  });
  t.test('schema: newRule defaults and shape', () => {
    const r = S.newRule(100);
    assert.match(r.id, /^r_[a-z0-9]{6,20}$/);
    assert.equal(r.name, 'New automation');
    assert.equal(r.isEnabled, true);
    assert.equal(r.trigger.type, 'task.created');
    assert.deepEqual(plain(r.conditions), { combinator: 'all', items: [] });
    assert.deepEqual(plain(r.actions), []);
    assert.equal(r.options.maxPerMinute, 20);
    assert.equal(r.meta.createdAt, 100);
  });
  t.test('schema: defaultSettings is English-only with booleans', () => {
    assert.deepEqual(plain(S.defaultSettings()), { language: 'en', catchUp: false, actionLog: false });
  });
  t.test('schema: limits constants sane', () => {
    assert.equal(S.LIMITS.maxRules, 100);
    assert.equal(S.LIMITS.maxConditions, 10);
    assert.equal(S.LIMITS.maxActions, 15);
    assert.equal(S.LIMITS.maxString, 200);
    assert.equal(S.LIMITS.maxRegex, 128);
    assert.equal(S.LIMITS.historyMax, 500);
  });

  t.test('validate: valid rule without registries passes', () => {
    const r = V.rule(rule());
    assert.equal(r.ok, true, r.errors.join('; '));
    assert.deepEqual(plain(r.errors), []);
  });
  t.test('validate: bad id rejected', () => {
    assert.equal(V.rule(rule({ id: 'abc' })).ok, false);
  });
  t.test('validate: id with uppercase rejected', () => {
    assert.equal(V.rule(rule({ id: 'r_ABC123' })).ok, false);
  });
  t.test('validate: id too long rejected', () => {
    assert.equal(V.rule(rule({ id: 'r_' + 'a'.repeat(21) })).ok, false);
  });
  t.test('validate: empty name rejected', () => {
    assert.equal(V.rule(rule({ name: '   ' })).ok, false);
  });
  t.test('validate: name >80 rejected', () => {
    assert.equal(V.rule(rule({ name: 'x'.repeat(81) })).ok, false);
  });
  t.test('validate: non-boolean isEnabled rejected', () => {
    assert.equal(V.rule(rule({ isEnabled: 'yes' })).ok, false);
  });
  t.test('validate: unknown top-level field rejected', () => {
    const r = V.rule(rule({ extra: 1 }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /extra/.test(e)));
  });
  t.test('validate: trigger must be object', () => {
    assert.equal(V.rule(rule({ trigger: 'task.created' })).ok, false);
  });
  t.test('validate: trigger missing type rejected', () => {
    assert.equal(V.rule(rule({ trigger: { params: {} } })).ok, false);
  });
  t.test('validate: trigger unknown field rejected', () => {
    assert.equal(V.rule(rule({ trigger: { type: 'task.created', value: 'x' } })).ok, false);
  });
  t.test('validate: trigger params non-object rejected', () => {
    assert.equal(V.rule(rule({ trigger: { type: 'task.created', params: 'x' } })).ok, false);
  });
  t.test('validate: conditions invalid combinator rejected', () => {
    const r = rule();
    r.conditions = { combinator: 'xor', items: [] };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: conditions items must be array', () => {
    const r = rule();
    r.conditions = { combinator: 'all', items: {} };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: more than 10 conditions rejected', () => {
    const r = rule();
    r.conditions = {
      combinator: 'all',
      items: Array.from({ length: 11 }, () => ({ type: 'task.isDone', params: {} })),
    };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: condition negate must be boolean', () => {
    const r = rule();
    r.conditions = { combinator: 'all', items: [{ type: 'task.isDone', params: {}, negate: 'no' }] };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: condition unknown field rejected', () => {
    const r = rule();
    r.conditions = { combinator: 'all', items: [{ type: 'task.isDone', params: {}, value: 1 }] };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: actions must be array', () => {
    assert.equal(V.rule(rule({ actions: {} })).ok, false);
  });
  t.test('validate: zero actions rejected', () => {
    assert.equal(V.rule(rule({ actions: [] })).ok, false);
  });
  t.test('validate: more than 15 actions rejected', () => {
    const r = rule();
    r.actions = Array.from({ length: 16 }, () => ({ type: 'ui.snack', params: { message: 'x' } }));
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: action unknown field rejected', () => {
    assert.equal(V.rule(rule({ actions: [{ type: 'ui.snack', params: {}, value: 'x' }] })).ok, false);
  });
  t.test('validate: options invalid onError rejected', () => {
    assert.equal(V.rule(rule({ options: { onError: 'stop' } })).ok, false);
  });
  t.test('validate: options maxPerMinute boundaries', () => {
    assert.equal(V.rule(rule({ options: { maxPerMinute: 0 } })).ok, false);
    assert.equal(V.rule(rule({ options: { maxPerMinute: 121 } })).ok, false);
    assert.equal(V.rule(rule({ options: { maxPerMinute: 1 } })).ok, true);
  });
  t.test('validate: options unknown key rejected', () => {
    assert.equal(V.rule(rule({ options: { maxPerMinute: 5, foo: 1 } })).ok, false);
  });
  t.test('validate: meta unknown key rejected', () => {
    const r = rule();
    r.meta = { ...r.meta, weird: 1 };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: meta invalid outcome rejected', () => {
    const r = rule();
    r.meta = { ...r.meta, lastOutcome: 'boom' };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: meta negative numbers rejected', () => {
    const r = rule();
    r.meta = { ...r.meta, runCount: -1 };
    assert.equal(V.rule(r).ok, false);
  });
  t.test('validate: doc duplicate ids rejected', () => {
    const res = V.doc({ schemaVersion: 2, rules: [rule(), rule()] });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /duplicate id/.test(e)));
  });
  t.test('validate: doc wrong schemaVersion rejected', () => {
    assert.equal(V.doc({ schemaVersion: 1, rules: [] }).ok, false);
  });
  t.test('validate: doc over maxRules rejected', () => {
    const rules = Array.from({ length: 101 }, (_, i) => rule({ id: 'r_id' + String(i).padStart(6, '0') }));
    assert.equal(V.doc({ schemaVersion: 2, rules }).ok, false);
  });
  t.test('validate: doc unknown top-level key rejected', () => {
    assert.equal(V.doc({ schemaVersion: 2, rules: [], extra: 1 }).ok, false);
  });
  t.test('validate: registry unknown trigger rejected', () => {
    const r = V.rule(rule({ trigger: { type: 'task.nope', params: {} } }), fakeRegs());
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /unknown trigger/.test(e)));
  });
  t.test('validate: registry unknown condition rejected', () => {
    const bad = rule();
    bad.conditions.items = [{ type: 'nope', params: {} }];
    const r = V.rule(bad, fakeRegs());
    assert.equal(r.ok, false);
  });
  t.test('validate: registry unknown action rejected', () => {
    const r = V.rule(rule({ actions: [{ type: 'nope', params: {} }] }), fakeRegs());
    assert.equal(r.ok, false);
  });
  t.test('validate: registry params errors and defaults', () => {
    const bad = rule({ actions: [{ type: 'ui.snack', params: { snackType: 'X', repeat: 9, tags: [] } }] });
    const r1 = V.rule(bad, fakeRegs());
    assert.equal(r1.ok, false);
    assert.ok(r1.errors.some((e) => /message/.test(e) && /required/.test(e)));
    assert.ok(r1.errors.some((e) => /snackType/.test(e)));
    assert.ok(r1.errors.some((e) => /repeat/.test(e)));
    assert.ok(r1.errors.some((e) => /tags/.test(e)));
    const good = rule({ actions: [{ type: 'ui.snack', params: { message: 'Hi' } }] });
    const r2 = V.rule(good, fakeRegs());
    assert.equal(r2.ok, true, r2.errors.join('; '));
    assert.equal(r2.rule.actions[0].params.snackType, 'SUCCESS');
  });
  t.test('validate: action customValidate runs (regex)', () => {
    const c = rule();
    c.conditions.items = [{ type: 'task.title', params: { match: 'regex', value: 'has space' } }];
    const r = V.rule(c, fakeRegs());
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /invalid regex/.test(e)));
  });
  t.test('validate: irreversible actions listed', () => {
    const r = V.rule(rule({ actions: [{ type: 'task.delete', params: {} }] }), fakeRegs());
    assert.equal(r.ok, true, r.errors.join('; '));
    assert.deepEqual(plain(r.irreversible), [0]);
  });
  t.test('validate: normalization trims name and fills defaults', () => {
    const r = V.rule(rule({ name: '  Hello  ', options: undefined, meta: undefined }));
    assert.equal(r.ok, true, r.errors.join('; '));
    assert.equal(r.rule.name, 'Hello');
    assert.equal(r.rule.options.onError, 'continue');
    assert.equal(r.rule.meta.runCount, 0);
  });
  t.test('validate: settings defaults and errors', () => {
    assert.equal(V.settings({}).ok, true);
    assert.equal(V.settings({ language: 'it' }).ok, false);
    assert.equal(V.settings({ catchUp: 'yes' }).ok, false);
    assert.equal(V.settings({ unknown: true }).ok, false);
    assert.deepEqual(plain(V.settings({ catchUp: true }).settings), {
      language: 'en',
      catchUp: true,
      actionLog: false,
    });
  });
  t.test('validate: params string length cap', () => {
    const fake = {
      triggers: null,
      conditions: null,
      actions: { ui: { params: { message: { type: 'string', required: true } } } },
    };
    const r = V.rule(rule({ actions: [{ type: 'ui', params: { message: 'x'.repeat(201) } }] }), fake);
    assert.equal(r.ok, false);
  });
  t.test('validate: params number[] and string[] item values', () => {
    const fake = {
      triggers: null,
      conditions: null,
      actions: {
        t: {
          params: {
            weekdays: { type: 'number[]', itemMin: 1, itemMax: 7, itemInteger: true, minItems: 1 },
            names: { type: 'string[]', itemValues: ['a', 'b'] },
          },
        },
      },
    };
    const r1 = V.rule(rule({ actions: [{ type: 't', params: { weekdays: [0], names: ['c'] } }] }), fake);
    assert.equal(r1.ok, false);
    assert.equal(r1.errors.filter((e) => /weekdays|names/.test(e)).length >= 2, true);
    const r2 = V.rule(rule({ actions: [{ type: 't', params: { weekdays: [1, 7], names: ['a'] } }] }), fake);
    assert.equal(r2.ok, true, r2.errors.join('; '));
  });
};
