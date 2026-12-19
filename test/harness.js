'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const HOST_DIR = path.join(ROOT, 'src/host');

function hostFiles(opts = {}) {
  const skipApp = opts.includeApp !== true;
  return fs
    .readdirSync(HOST_DIR)
    .filter((f) => /^\d\d-.*\.js$/.test(f))
    .filter((f) => !(skipApp && f.startsWith('30-')))
    .sort();
}

const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const flush = () => new Promise((r) => setImmediate(r));

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ---------------- Fake IndexedDB (SUP_OPS state_cache) ----------------
function createFakeIdb(opts = {}) {
  const mode = opts.mode || 'ok'; // ok | unavailable | no-db | no-store | no-state | corrupt-tree | bad-json-get
  const tree = opts.menuTree || {
    projectTree: [
      {
        k: 'f',
        id: 'f_lavoro',
        name: 'Lavoro',
        isExpanded: true,
        children: [
          {
            k: 'f',
            id: 'f_lv_poste',
            name: 'LV-Poste',
            children: [
              { k: 'p', id: 'p_hub' },
              { k: 'p', id: 'p_nesb' },
            ],
          },
          {
            k: 'f',
            id: 'f_lv_src',
            name: 'LV-Sourcesense',
            children: [{ k: 'p', id: 'p_patch' }],
          },
        ],
      },
      { k: 'f', id: 'f_pers', name: 'Personale', children: [{ k: 'p', id: 'p_personal' }] },
    ],
  };
  const fake = {
    databases() {
      return Promise.resolve(mode === 'unavailable' ? [] : [{ name: 'SUP_OPS', version: 11 }]);
    },
    open(name) {
      if (mode === 'unavailable' || name !== 'SUP_OPS') throw new Error('Database not available: ' + name);
      const req = { result: null, error: null, onsuccess: null, onerror: null };
      const db = {
        objectStoreNames: { contains: (n) => mode !== 'no-store' && n === 'state_cache' },
        close() {},
        transaction() {
          return {
            objectStore() {
              return {
                get(key) {
                  const g = { result: undefined, error: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (mode === 'no-state') {
                      g.result = undefined;
                    } else if (mode === 'corrupt-tree') {
                      g.result = { id: 'current', state: { menuTree: { projectTree: 'broken' } } };
                    } else if (mode === 'bad-json-get') {
                      g.error = new Error('read failed');
                      if (g.onerror) g.onerror({ target: g });
                      return;
                    } else {
                      g.result = { id: 'current', state: { menuTree: clone(tree) } };
                    }
                    if (g.onsuccess) g.onsuccess({ target: g });
                  });
                  return g;
                },
              };
            },
          };
        },
      };
      queueMicrotask(() => {
        req.result = db;
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    },
  };
  return fake;
}

// ---------------- Fake PluginAPI ----------------
class FakePluginAPI {
  constructor(opts = {}) {
    this.tasks = clone(opts.tasks || []);
    this.projects = clone(
      opts.projects === undefined
        ? [{ id: 'p_hub', title: 'Hub', isArchived: false }]
        : opts.projects,
    );
    this.tags = clone(
      opts.tags === undefined ? [{ id: 't_lavoro', title: 'lavoro', color: null }] : opts.tags,
    );
    this.counters = { ...(opts.counters || {}) };
    this.synced = { ...(opts.synced || {}) };
    this.failUpdate = opts.failUpdate || null;
    this.failAddTag = opts.failAddTag || null;
    this.hooks = {};
    this.ready = null;
    this.unload = null;
    this.messageHandler = null;
    this.indexedDB = opts.indexedDB || createFakeIdb(opts.idb);
    this.storage = opts.storage || {};
    this.calls = {
      updateTask: [],
      addTask: [],
      deleteTask: [],
      addTag: [],
      updateTag: [],
      addProject: [],
      updateProject: [],
      deleteProject: [],
      setCounter: [],
      incrementCounter: [],
      decrementCounter: [],
      incrementCounter: [],
      startTracking: [],
      stopTracking: [],
      selectTask: [],
      showSnack: [],
      notify: [],
      openDialog: [],
      downloadFile: [],
      dispatchAction: [],
      shortcuts: [],
      unregisteredShortcuts: [],
      headerButtons: [],
      persistDataSynced: [],
      openProject: [],
    };
    this.logs = [];
    this.errors = [];
    this._updateCount = 0;
    this._taskSeq = 0;
    this.nowMs = opts.now || Date.parse('2026-12-19T12:00:00');
    this._onWrite = opts.onWrite || null;
  }

  logInfo(m) {
    this.logs.push(String(m));
  }

  registerHook(hook, fn) {
    (this.hooks[hook] = this.hooks[hook] || []).push(fn);
  }

  async emitHook(hook, payload) {
    for (const fn of this.hooks[hook] || []) {
      const r = fn(payload);
      if (r && typeof r.then === 'function') await r;
    }
    await flush();
  }

  registerHeaderButton(cfg) {
    this.calls.headerButtons.push(cfg);
  }

  registerShortcut(cfg) {
    this.calls.shortcuts.push(cfg);
  }

  unregisterShortcut(id) {
    this.calls.unregisteredShortcuts.push(id);
  }

  registerMenuEntry() {}
  registerSidePanelButton() {}
  registerTaskContextMenuEntry() {}
  registerWorkContextHeaderButton() {}

  onReady(fn) {
    this.ready = fn;
  }

  onUnload(fn) {
    this.unload = fn;
  }

  onMessage(fn) {
    this.messageHandler = fn;
  }

  showIndexHtmlAsView() {}

  async sendMessage(msg) {
    if (!this.messageHandler) throw new Error('no message handler');
    return await this.messageHandler(msg);
  }

  async runReady() {
    if (this.ready) await this.ready();
    await flush();
  }

  async runUnload() {
    if (this.unload) await this.unload();
  }

  async getTasks() {
    return clone(this.tasks);
  }
  async getArchivedTasks() {
    return [];
  }
  async getCurrentContextTasks() {
    return clone(this.tasks);
  }
  async getSelectedTask() {
    return this._selectedTask ? clone(this._selectedTask) : null;
  }
  async getFocusedTask() {
    return this._focusedTask ? clone(this._focusedTask) : null;
  }
  async getAppState() {
    return { tasks: {}, projects: {}, tags: {}, notes: {}, taskRepeatCfgs: {}, simpleCounters: {}, globalConfig: {} };
  }
  async selectTask(id) {
    this.calls.selectTask.push(id);
  }
  async reInitData() {}

  _checkUpdateFail(id) {
    if (!this.failUpdate) return null;
    return this.failUpdate(id, this._updateCount);
  }

  async updateTask(id, updates, options) {
    this._updateCount += 1;
    this.calls.updateTask.push({ id, updates: clone(updates), options: clone(options) });
    const e = this._checkUpdateFail(id);
    if (e) throw e;
    const t = this.tasks.find((x) => x.id === id);
    if (this._onWrite) this._onWrite('updateTask', id, updates);
    if (!t) return;
    Object.keys(updates).forEach((k) => {
      if (updates[k] !== undefined) t[k] = clone(updates[k]);
    });
  }

  async addTask(data) {
    this._taskSeq += 1;
    const id = data.id || 'new_task_' + this._taskSeq;
    const t = Object.assign(
      { id, title: data.title, notes: '', projectId: null, tagIds: [], isDone: false, timeEstimate: 0, timeSpent: 0, subTaskIds: [], created: this.nowMs },
      clone(data),
    );
    id && (t.id = id);
    delete t.parentId;
    if (data.parentId) t.parentId = data.parentId;
    this.tasks.push(t);
    this.calls.addTask.push({ data: clone(data), id });
    if (this._onWrite) this._onWrite('addTask', t.id, data);
    return t.id;
  }

  async deleteTask(id) {
    this.calls.deleteTask.push(id);
    this.tasks = this.tasks.filter((t) => t.id !== id);
    if (this._onWrite) this._onWrite('deleteTask', id, {});
  }

  async batchUpdateForProject() {
    return { success: true, createdTaskIds: {} };
  }

  async getAllProjects() {
    return clone(this.projects);
  }
  async addProject(data) {
    const id = 'p_' + (this.projects.length + 1) + '_' + Math.random().toString(36).slice(2, 6);
    this.projects.push({ id, title: data.title, isArchived: false });
    this.calls.addProject.push({ data: clone(data), id });
    return id;
  }
  async updateProject(id, updates) {
    this.calls.updateProject.push({ id, updates: clone(updates) });
    const p = this.projects.find((x) => x.id === id);
    if (!p) throw new Error('Project not found: ' + id);
    Object.assign(p, clone(updates));
  }
  async deleteProject(id) {
    this.calls.deleteProject.push(id);
    this.projects = this.projects.filter((p) => p.id !== id);
  }

  async getAllTags() {
    return clone(this.tags);
  }
  async addTag(data) {
    if (this.failAddTag) throw new Error(this.failAddTag);
    const id = 't_' + (data.title || 'tag').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const tag = Object.assign({ id, title: data.title, color: null }, clone(data));
    this.tags.push(tag);
    this.calls.addTag.push({ data: clone(data), id });
    return id;
  }
  async updateTag(id, updates) {
    this.calls.updateTag.push({ id, updates: clone(updates) });
    const t = this.tags.find((x) => x.id === id);
    if (!t) throw new Error('Tag not found: ' + id);
    Object.assign(t, clone(updates));
  }

  async getCounter(id) {
    return Object.prototype.hasOwnProperty.call(this.counters, id) ? this.counters[id] : null;
  }
  async setCounter(id, value) {
    this.calls.setCounter.push({ id, value });
    this.counters[id] = value;
  }
  async incrementCounter(id, by) {
    const n = by === undefined ? 1 : by;
    this.calls.incrementCounter.push({ id, by: n });
    const cur = (await this.getCounter(id)) || 0;
    this.counters[id] = cur + n;
    return this.counters[id];
  }
  async decrementCounter(id, by) {
    const n = by === undefined ? 1 : by;
    this.calls.decrementCounter.push({ id, by: n });
    const cur = (await this.getCounter(id)) || 0;
    this.counters[id] = Math.max(0, cur - n);
    return this.counters[id];
  }
  async deleteCounter(id) {
    delete this.counters[id];
  }
  async getAllCounters() {
    return clone(this.counters);
  }

  async startTracking(id) {
    this.calls.startTracking.push(id);
  }
  async stopTracking() {
    this.calls.stopTracking.push(true);
  }
  async openProject(id) {
    if (!this.projects.some((p) => p.id === id)) throw new Error('Project not found: ' + id);
    this.calls.openProject.push(id);
  }

  showSnack(cfg) {
    this.calls.showSnack.push(clone(cfg));
  }
  async notify(cfg) {
    this.calls.notify.push(clone(cfg));
  }
  async openDialog(cfg) {
    this.calls.openDialog.push(clone(cfg));
    return undefined;
  }
  async downloadFile(filename, data) {
    this.calls.downloadFile.push({ filename, data });
  }
  dispatchAction(action) {
    this.calls.dispatchAction.push(clone(action));
  }

  async persistDataSynced(data, key) {
    const k = key || '';
    this.synced[k] = data;
    this.calls.persistDataSynced.push({ key: k, bytes: data.length });
  }
  async loadSyncedData(key) {
    const k = key || '';
    return Object.prototype.hasOwnProperty.call(this.synced, k) ? this.synced[k] : null;
  }
  async listSyncedDataKeys(prefix) {
    return Object.keys(this.synced).filter((k) => !prefix || k.startsWith(prefix)).sort();
  }
  async triggerSync() {}
}

function loadHost(opts = {}) {
  const ctx = {
    console: {
      log: (...a) => (opts.logs || (opts.logs = [])).push(a.map(String).join(' ')),
      error: (...a) => (opts.errors || (opts.errors = [])).push(a.map(String).join(' ')),
      warn: (...a) => (opts.errors || (opts.errors = [])).push(a.map(String).join(' ')),
    },
    indexedDB: opts.indexedDB,
    localStorage: opts.localStorage,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    TextEncoder,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext('var SpA = {};', ctx);
  const files = opts.files || hostFiles(opts);
  for (const f of files) {
    const code = fs.readFileSync(path.join(HOST_DIR, f), 'utf8');
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx.SpA;
}

function uiFiles() {
  const UI_DIR = path.join(ROOT, 'src/ui');
  const out = [];
  ['strings.js', 'presenter.js', 'api-client.js', 'router.js'].forEach((f) => {
    if (fs.existsSync(path.join(UI_DIR, f))) out.push(f);
  });
  const viewsDir = path.join(UI_DIR, 'views');
  if (fs.existsSync(viewsDir)) {
    fs.readdirSync(viewsDir).filter((f) => f.endsWith('.js')).sort().forEach((f) => out.push('views/' + f));
  }
  return out;
}

function loadUi(opts = {}) {
  const ctx = {
    console: {
      log: (...a) => (opts.logs || (opts.logs = [])).push(a.map(String).join(' ')),
      error: (...a) => (opts.errors || (opts.errors = [])).push(a.map(String).join(' ')),
      warn: (...a) => (opts.errors || (opts.errors = [])).push(a.map(String).join(' ')),
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Promise,
    Set,
    Map,
    RegExp,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.document = opts.document || undefined;
  ctx.PluginAPI = opts.PluginAPI || undefined;
  ctx.parent = opts.parent || undefined;
  ctx.addEventListener = opts.addEventListener || function () {};
  ctx.removeEventListener = opts.removeEventListener || function () {};
  ctx.postMessage = opts.postMessage || function () {};
  ctx.location = opts.location || { hash: '' };
  vm.createContext(ctx);
  const files = opts.files || uiFiles();
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, 'src/ui', f), 'utf8');
    if (code.indexOf('__CATALOG__') !== -1) throw new Error('catalog placeholder not replaced in presenter.js');
    vm.runInContext(code, ctx, { filename: f });
  }
  return { UI: ctx.SpAUI, ctx };
}

function makeMemoryStorage() {
  const data = {};
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
    _data: data,
  };
}

module.exports = {
  ROOT,
  HOST_DIR,
  hostFiles,
  plain,
  clone,
  flush,
  createFakeIdb,
  FakePluginAPI,
  loadHost,
  loadUi,
  uiFiles,
  makeMemoryStorage,
};
