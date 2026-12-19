'use strict';

const assert = require('node:assert/strict');
const { loadHost, plain } = require('../harness');

const task = (over = {}) => ({
  id: 't1',
  title: 'Task',
  notes: '',
  projectId: 'p1',
  tagIds: ['a'],
  isDone: false,
  parentId: null,
  dueDay: null,
  timeEstimate: 0,
  timeSpent: 0,
  created: 1000,
  updated: 1000,
  ...over,
});

module.exports = async function (t) {
  const SpA = loadHost();
  const Snap = SpA.snapshot;

  t.test('snapshot: snapshotOf copies fields and tagIds array', () => {
    const src = task({ tagIds: ['a'] });
    const s = Snap.snapshotOf(src);
    src.tagIds.push('b');
    assert.deepEqual(plain(s.tagIds), ['a']);
    assert.equal(s.projectId, 'p1');
    assert.equal(s.title, 'Task');
  });
  t.test('snapshot: snapshotOf invalid returns null', () => {
    assert.equal(Snap.snapshotOf(null), null);
    assert.equal(Snap.snapshotOf({}), null);
  });
  t.test('snapshot: load and get return clone (mutation safe)', () => {
    const store = Snap.create();
    assert.equal(store.load([task(), task({ id: 't2' })]), 2);
    const s = store.get('t1');
    s.title = 'changed';
    assert.equal(store.get('t1').title, 'Task');
    assert.equal(store.size(), 2);
  });
  t.test('snapshot: updateFromTask diff fields and tags', () => {
    const store = Snap.create();
    store.load([task({ tagIds: ['a', 'b'] })]);
    const res = store.applyUpdate(task({ title: 'New', tagIds: ['b', 'c'], isDone: false }), {
      title: 'New',
    });
    assert.equal(res.hasSnapshot, true);
    assert.deepEqual(plain(res.diff.changedFields).sort(), ['tagIds', 'title']);
    assert.deepEqual(plain(res.diff.tagsAdded), ['c']);
    assert.deepEqual(plain(res.diff.tagsRemoved), ['a']);
    assert.equal(store.get('t1').title, 'New');
  });
  t.test('snapshot: reopened derived from isDone true -> false', () => {
    const store = Snap.create();
    store.load([task({ isDone: true })]);
    const res = store.applyUpdate(task({ isDone: false }), { isDone: false });
    assert.equal(res.diff.reopened, true);
    assert.ok(res.diff.changedFields.includes('isDone'));
  });
  t.test('snapshot: no previous snapshot yields changes-based diff without reopen', () => {
    const store = Snap.create();
    const res = store.applyUpdate(task({ isDone: false }), { isDone: false, title: 'X' });
    assert.equal(res.hasSnapshot, false);
    assert.equal(res.diff.reopened, false);
    assert.deepEqual(plain(res.diff.changedFields).sort(), ['isDone', 'title']);
    assert.equal(res.previous, null);
  });
  t.test('snapshot: remove returns snapshot once', () => {
    const store = Snap.create();
    store.load([task()]);
    assert.equal(store.remove('t1').id, 't1');
    assert.equal(store.remove('t1'), null);
    assert.equal(store.size(), 0);
  });
  t.test('snapshot: clear empties store', () => {
    const store = Snap.create();
    store.load([task()]);
    store.clear();
    assert.equal(store.size(), 0);
    assert.equal(store.get('t1'), null);
  });
  t.test('snapshot: computeDiff no changes', () => {
    const s = Snap.snapshotOf(task());
    const d = Snap.computeDiff(s, Snap.snapshotOf(task()), null);
    assert.deepEqual(plain(d.changedFields), []);
    assert.equal(d.reopened, false);
  });
  t.test('snapshot: completion false -> true is not reopen', () => {
    const prev = Snap.snapshotOf(task({ isDone: false }));
    const curr = Snap.snapshotOf(task({ isDone: true }));
    const d = Snap.computeDiff(prev, curr, null);
    assert.equal(d.reopened, false);
    assert.deepEqual(plain(d.changedFields), ['isDone']);
  });
  t.test('snapshot: project/dueDay changes detected', () => {
    const prev = Snap.snapshotOf(task({ projectId: 'p1', dueDay: null }));
    const curr = Snap.snapshotOf(task({ projectId: 'p2', dueDay: '2026-12-20' }));
    const d = Snap.computeDiff(prev, curr, null);
    assert.ok(d.changedFields.includes('projectId'));
    assert.ok(d.changedFields.includes('dueDay'));
  });
};
