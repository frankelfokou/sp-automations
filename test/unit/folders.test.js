'use strict';

const assert = require('node:assert/strict');
const { loadHost, createFakeIdb, plain } = require('../harness');

const TREE = [
  {
    k: 'f',
    id: 'f_root',
    name: 'Root',
    children: [
      { k: 'p', id: 'p_direct1' },
      {
        k: 'f',
        id: 'f_sub',
        name: 'Sub',
        children: [
          { k: 'p', id: 'p_sub1' },
          { k: 'f', id: 'f_deep', name: 'Deep', children: [{ k: 'p', id: 'p_deep1' }] },
        ],
      },
    ],
  },
];

module.exports = async function (t) {
  const SpA = loadHost();

  t.test('folders: validateTree valid', () => {
    assert.deepEqual(plain(SpA.folders.validateTree(TREE)), []);
  });
  t.test('folders: validateTree rejects non-array', () => {
    assert.equal(SpA.folders.validateTree({}).length > 0, true);
  });
  t.test('folders: validateTree rejects bad node shapes', () => {
    assert.equal(SpA.folders.validateTree([null]).length > 0, true);
    assert.equal(SpA.folders.validateTree([{ k: 'p' }]).length > 0, true);
    assert.equal(SpA.folders.validateTree([{ k: 'f', id: 'x', children: 'no' }]).length > 0, true);
    assert.equal(SpA.folders.validateTree([{ k: 'z', id: 'x' }]).length > 0, true);
  });
  t.test('folders: fromTree flat list with depth and counts', () => {
    const idx = SpA.folders.fromTree(TREE);
    assert.deepEqual(plain(idx.folders()), [
      { id: 'f_root', name: 'Root', depth: 0, projectCount: 3, hasSubfolders: true },
      { id: 'f_sub', name: 'Sub', depth: 1, projectCount: 2, hasSubfolders: true },
      { id: 'f_deep', name: 'Deep', depth: 2, projectCount: 1, hasSubfolders: false },
    ]);
  });
  t.test('folders: direct projects exclude subfolders', () => {
    const idx = SpA.folders.fromTree(TREE);
    assert.deepEqual(plain(idx.projectsInFolder('f_root', false)), ['p_direct1']);
    assert.deepEqual(plain(idx.directProjects('f_sub')), ['p_sub1']);
  });
  t.test('folders: include subfolders recursive', () => {
    const idx = SpA.folders.fromTree(TREE);
    assert.deepEqual(plain(idx.projectsInFolder('f_root', true)), ['p_direct1', 'p_sub1', 'p_deep1']);
    assert.deepEqual(plain(idx.projectsInFolder('f_sub', true)), ['p_sub1', 'p_deep1']);
  });
  t.test('folders: unknown folder returns empty', () => {
    const idx = SpA.folders.fromTree(TREE);
    assert.deepEqual(plain(idx.projectsInFolder('nope', true)), []);
    assert.equal(idx.isKnownFolder('nope'), false);
    assert.equal(idx.folderName('nope'), null);
  });
  t.test('folders: membership respects includeSubfolders', () => {
    const idx = SpA.folders.fromTree(TREE);
    assert.equal(idx.isProjectInFolder('p_direct1', 'f_root', false), true);
    assert.equal(idx.isProjectInFolder('p_deep1', 'f_root', false), false);
    assert.equal(idx.isProjectInFolder('p_deep1', 'f_root', true), true);
    assert.equal(idx.isProjectInFolder('p_deep1', 'f_sub', true), true);
    assert.equal(idx.isProjectInFolder('p_deep1', 'f_deep', false), true);
    assert.equal(idx.isProjectInFolder('unknown', 'f_root', true), false);
  });
  t.test('folders: ancestorsOfProject root to leaf', () => {
    const idx = SpA.folders.fromTree(TREE);
    assert.deepEqual(plain(idx.ancestorsOfProject('p_deep1')), ['f_root', 'f_sub', 'f_deep']);
    assert.deepEqual(plain(idx.ancestorsOfProject('p_direct1')), ['f_root']);
    assert.deepEqual(plain(idx.ancestorsOfProject('unknown')), []);
  });
  t.test('folders: empty tree valid with zero folders', () => {
    const idx = SpA.folders.fromTree([]);
    assert.equal(idx.folders().length, 0);
    assert.equal(idx.projectCount(), 0);
  });
  t.test('folders: fromTree throws on invalid tree', () => {
    assert.throws(() => SpA.folders.fromTree([{ k: 'bad' }]), /Invalid folder tree/);
  });
  t.test('folders: readMenuTree success', async () => {
    const res = await SpA.folders.readMenuTree(createFakeIdb());
    assert.equal(res.ok, true);
    assert.ok(Array.isArray(res.projectTree));
  });
  t.test('folders: readMenuTree unavailable database', async () => {
    const res = await SpA.folders.readMenuTree(createFakeIdb({ mode: 'unavailable' }));
    assert.equal(res.ok, false);
    assert.match(res.error, /SUP_OPS database not found/);
  });
  t.test('folders: readMenuTree missing store', async () => {
    const res = await SpA.folders.readMenuTree(createFakeIdb({ mode: 'no-store' }));
    assert.equal(res.ok, false);
    assert.match(res.error, /state_cache store not found/);
  });
  t.test('folders: readMenuTree missing menuTree', async () => {
    const res = await SpA.folders.readMenuTree(createFakeIdb({ mode: 'no-state' }));
    assert.equal(res.ok, false);
    assert.match(res.error, /menuTree missing/);
  });
  t.test('folders: readMenuTree invalid tree visible error', async () => {
    const res = await SpA.folders.readMenuTree(createFakeIdb({ mode: 'corrupt-tree' }));
    assert.equal(res.ok, false);
    assert.match(res.error, /Invalid folder tree/);
  });
  t.test('folders: readMenuTree get error maps to message', async () => {
    const res = await SpA.folders.readMenuTree(createFakeIdb({ mode: 'bad-json-get' }));
    assert.equal(res.ok, false);
    assert.match(res.error, /Application state read failed/);
  });
  t.test('folders: readMenuTree without indexedDB', async () => {
    const res = await SpA.folders.readMenuTree(null);
    assert.equal(res.ok, false);
    assert.match(res.error, /IndexedDB is not available/);
  });
  t.test('folders: manager refresh success and delegations', async () => {
    const mgr = SpA.folders.createManager(createFakeIdb());
    const st = await mgr.refresh(100);
    assert.equal(st.ok, true);
    assert.equal(mgr.status().folderCount > 0, true);
    assert.ok(mgr.list().length > 0);
    assert.equal(mgr.isProjectInFolder('p_personal', 'f_pers', false), true);
    assert.equal(mgr.projectsInFolder('f_lavoro', true).length, 3);
    assert.ok(mgr.folderName('f_lavoro'));
  });
  t.test('folders: manager failure keeps visible error and clears index', async () => {
    const mgr = SpA.folders.createManager(createFakeIdb({ mode: 'corrupt-tree' }));
    const st = await mgr.refresh(50);
    assert.equal(st.ok, false);
    assert.match(mgr.status().error, /Invalid folder tree/);
    assert.equal(mgr.get(), null);
    assert.equal(mgr.list().length, 0);
  });
};
