'use strict';

const assert = require('node:assert/strict');
const { loadHost } = require('../harness');

module.exports = async function (t) {
  const SpA = loadHost();
  const T = SpA.templates;

  t.test('templates: whitelist contains required vars', () => {
    for (const v of [
      'task.title',
      'task.notes',
      'task.id',
      'task.project.title',
      'task.folder.name',
      'task.dueDay',
      'project.title',
      'folder.name',
      'tag.title',
      'today',
      'now',
      'time',
      'trigger.type',
      'rule.name',
    ]) {
      assert.ok(T.WHITELIST.includes(v), v);
    }
  });
  t.test('templates: validate simple template', () => {
    const r = T.validate('Task {{task.title}} done');
    assert.equal(r.ok, true);
    assert.deepEqual(JSON.parse(JSON.stringify(r.tokens)), ['task.title']);
  });
  t.test('templates: runtime render replaces values', () => {
    const r = T.render('Hi {{task.title}} on {{today}}', {
      task: { title: 'Fix it' },
      today: '2026-12-19',
    });
    assert.equal(r.text, 'Hi Fix it on 2026-12-19');
    assert.deepEqual(JSON.parse(JSON.stringify(r.missing)), []);
  });
  t.test('templates: unknown variable fails validation', () => {
    const r = T.validate('Hi {{secret.token}}');
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /unknown template variable/.test(e)));
  });
  t.test('templates: unbalanced braces invalid', () => {
    assert.equal(T.validate('Hi {{task.title').ok, false);
    assert.equal(T.validate('Hi task.title}}').ok, false);
  });
  t.test('templates: non-string template invalid', () => {
    assert.equal(T.validate(42).ok, false);
    assert.equal(T.validate(null).ok, false);
  });
  t.test('templates: too long template invalid', () => {
    assert.equal(T.validate('x'.repeat(401)).ok, false);
  });
  t.test('templates: multiple tokens and whitespace variants', () => {
    const r = T.render('{{task.title}}/{{ task.id }}/{{rule.name}}', {
      task: { title: 'A', id: 't1' },
      rule: { name: 'R' },
    });
    assert.equal(r.text, 'A/t1/R');
  });
  t.test('templates: missing runtime value becomes empty with warning list', () => {
    const r = T.render('X {{task.title}} Y', { task: {} });
    assert.equal(r.text, 'X  Y');
    assert.deepEqual(JSON.parse(JSON.stringify(r.missing)), ['task.title']);
  });
  t.test('templates: nested path null safe', () => {
    const r = T.render('{{task.project.title}}', { task: null });
    assert.equal(r.text, '');
    assert.deepEqual(JSON.parse(JSON.stringify(r.missing)), ['task.project.title']);
  });
  t.test('templates: special chars preserved (no implicit HTML)', () => {
    const r = T.render('{{task.title}}', { task: { title: '<b>&"x"</b>' } });
    assert.equal(r.text, '<b>&"x"</b>');
  });
  t.test('templates: empty template valid and renders empty', () => {
    assert.equal(T.validate('').ok, true);
    assert.equal(T.render('', {}).text, '');
  });
  t.test('templates: numbers/booleans stringified', () => {
    const r = T.render('{{task.dueDay}}', { task: { dueDay: 0 } });
    assert.equal(r.text, '0');
  });
};
