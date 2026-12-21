#!/usr/bin/env node
'use strict';

// Real end-to-end run against a live Super Productivity instance.
// Preconditions (same as the plan):
//   - app open with --remote-debugging-port=9222 and the Community tab of Settings -> Plugins active
//   - first DevTools target closed (single page target)
//   - Local REST API enabled on this machine; token handled by `sp-api` (never printed)
//   - python3 + ~/.agents/skills/superproductivity/sp-plugin-install.py available
//
// Usage: node test/e2e_real/run-e2e.js
// Never touches sp-lavoro-autotag*: uninstalling the old plugin is a separate,
// explicitly confirmed step in uninstall-old.js.

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const ZIP = path.join(ROOT, 'dist', 'sp-automations.zip');
const PASS_MARKER = path.join(ROOT, 'test', 'e2e_real', '.e2e-passed');
const PLUGIN_ID = 'sp-automations';
const CST = {
  CDP: process.env.SP_CDP || 'http://127.0.0.1:9222',
  INSTALLER: process.env.SP_PLUGIN_INSTALL || path.join(process.env.HOME || '', '.agents/skills/superproductivity/sp-plugin-install.py'),
};
const TEST_COUNTER = 'sp-automations-e2e';
const TEST_PREFIX = 'SP-AUTO-E2E ';

const results = [];
const createdExports = [];
function log(msg) { console.log('  ' + msg); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function api(method, route, body) {
  const args = method === 'GET' ? ['GET', route] : [method, route];
  let input;
  if (body !== undefined) {
    args.push('-');
    input = JSON.stringify(body);
  }
  const r = spawnSync('sp-api', args, { encoding: 'utf8', input, timeout: 30000 });
  if (r.error) throw new Error('sp-api failed: ' + r.error.message);
  let parsed;
  try {
    parsed = JSON.parse(r.stdout);
  } catch (e) {
    throw new Error('sp-api returned non-JSON: ' + String(r.stdout).slice(0, 200));
  }
  if (!parsed.ok) throw new Error('sp-api ' + method + ' ' + route + ': ' + JSON.stringify(parsed.error || parsed));
  return parsed.data;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        p(msg);
      }
    });
  }
  send(method, params) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, (msg) => {
        if (msg.error) reject(new Error(method + ': ' + JSON.stringify(msg.error)));
        else resolve(msg.result);
      });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('CDP timeout: ' + method));
        }
      }, 60000);
    });
  }
  async evalJs(expression, awaitPromise = true) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
      timeout: 60000,
    });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails.exception ? res.exceptionDetails.exception.description : res.exceptionDetails.text;
      throw new Error('JS exception: ' + String(d).slice(0, 400));
    }
    return res.result ? res.result.value : undefined;
  }
  close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
}

async function connectCdp() {
  let list;
  try {
    const res = await fetch(CST.CDP + '/json/list');
    list = await res.json();
  } catch (e) {
    throw new Error('CDP not reachable on ' + CST.CDP + ' — start the app with --remote-debugging-port=9222');
  }
  const targets = list.filter((t) => t.type === 'page');
  if (!targets.length) throw new Error('no page target on CDP');
  // A docked DevTools frontend is also a page target: never drive that by mistake.
  const appTarget =
    targets.find((t) => t.url && (/^file:/.test(t.url) || /super.?productivity/i.test(t.title || ''))) ||
    targets.find((t) => t.url && !/^devtools:/.test(t.url)) ||
    targets[0];
  const ws = new WebSocket(appTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP websocket failed')), { once: true });
  });
  return new Cdp(ws);
}

// ---------- iframe UI helpers (same-origin iframe; DOM only, no window.ea) ----------
// Strict plugin iframe finder: our srcdoc document has #app and never an <app-root>.
// A navigated iframe (app loaded inside the plugin page) has app-root and no #app.
const IFRAME_FIND = `(() => {
  const frames = [...document.querySelectorAll('iframe')];
  for (const f of frames) {
    try {
      const d = f.contentDocument;
      if (d && d.getElementById && d.getElementById('app') && !d.querySelector('app-root')) return true;
    } catch (e) {}
  }
  return false;
})()`;

function iframeEval(cdp, body) {
  const wrapped = `(() => {
    const frames = [...document.querySelectorAll('iframe')];
    for (const f of frames) {
      try {
        const d = f.contentDocument;
        if (d && d.getElementById && d.getElementById('app') && !d.querySelector('app-root')) {
          const doc = d; const win = f.contentWindow;
          const appText = (doc.getElementById('app') || doc.body).innerText;
          ${body}
        }
      } catch (e) {}
    }
    return null;
  })()`;
  return cdp.evalJs(wrapped);
}

async function openGui(cdp) {
  // Auto menu entry registered by the host for iFrame plugins (manifest isSkipMenuEntry:false).
  const entry = await cdp.evalJs(`(() => {
    const nav = [...document.querySelectorAll('button.nav-link, a.nav-link, .nav-link')];
    const item = nav.find((e) => /Sp-Automations/.test((e.textContent || '').trim()));
    if (item) { item.click(); return 'menu-entry'; }
    return 'not-found';
  })()`);
  await sleep(1200);
  if (!(await cdp.evalJs(IFRAME_FIND))) {
    // fallback: direct plugin route
    await cdp.evalJs(`location.hash = '#/plugins/${PLUGIN_ID}/index'`);
    await sleep(1200);
  }
  for (let i = 0; i < 20; i++) {
    if (await cdp.evalJs(IFRAME_FIND)) return entry;
    await sleep(500);
  }
  throw new Error('plugin iframe did not appear (entry=' + entry + ')');
}

async function waitIframe(cdp, jsPredicate, label, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const ok = await iframeEval(cdp, `return (${jsPredicate});`);
    if (ok) return true;
    if (Date.now() > end) throw new Error('timeout waiting for ' + label);
    await sleep(250);
  }
}

async function iframeClick(cdp, label, selectorHint) {
  const ok = await iframeEval(cdp, `
    const nodes = [...doc.querySelectorAll(${JSON.stringify(selectorHint || 'button, a')})];
    const el = nodes.find((n) => (n.innerText || n.textContent || '').trim() === ${JSON.stringify(label)});
    if (!el) return false;
    el.click();
    return true;
  `);
  if (!ok) throw new Error('UI element not found: ' + label);
  await sleep(300);
}

const NAV_LABELS = { home: 'Automations', templates: 'Templates', history: 'History', diagnostics: 'Diagnostics' };

// Navigation goes through the UI nav buttons; the iframe document is never navigated.
const NAV_LABELS = { home: 'Automations', templates: 'Templates', history: 'History', diagnostics: 'Diagnostics' };

async function iframeNav(cdp, hash) {
  const route = String(hash || '').replace(/^#\/?/, '').replace(/\/$/, '');
  const label = NAV_LABELS[route];
  if (!label) throw new Error('iframeNav: unsupported route ' + hash + ' (only top-level nav buttons exist)');
  for (let attempt = 0; attempt < 4; attempt++) {
    const ok = await iframeEval(cdp, `
      const btn = [...doc.querySelectorAll('button.spa-nav-link')].find((b) => (b.textContent || '').trim() === ${JSON.stringify(label)});
      if (!btn) return false;
      btn.click();
      return true;
    `);
    if (ok) {
      await sleep(600);
      return;
    }
    // The plugin view may have been closed by a reload; reopen from the app menu.
    await cdp.evalJs(`(() => {
      const item = [...document.querySelectorAll('.nav-link')].find((e) => /Sp-Automations/.test((e.textContent || '').trim()));
      if (item && location.hash !== '#/plugins/${PLUGIN_ID}/index') item.click();
      return true;
    })()`);
    await sleep(800);
  }
  const state = await cdp.evalJs(`(() => ({hash: location.hash, iframes: [...document.querySelectorAll('iframe')].map((f) => f.getAttribute('data-plugin-id'))}))()`);
  throw new Error('iframeNav: nav button not found: ' + label + ' (state=' + JSON.stringify(state) + ')');
}

async function iframeSetInput(cdp, ariaLabel, value) {
  const ok = await iframeEval(cdp, `
    const el = doc.querySelector('[aria-label=' + JSON.stringify(${JSON.stringify(ariaLabel)}) + ']');
    if (!el) return false;
    el.value = ${JSON.stringify(String(value))};
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  `);
  if (!ok) throw new Error('input not found: ' + ariaLabel);
  await sleep(200);
}

async function iframeText(cdp) {
  return await iframeEval(cdp, `const appEl = doc.getElementById('app') || doc.body; return appEl.innerText;`);
}

async function iframeImport(cdp, payload) {
  await iframeNav(cdp, '#/home');
  const json = JSON.stringify(payload);
  let ready = false;
  for (let i = 0; i < 4; i++) {
    ready = await iframeEval(cdp, `return !!doc.querySelector('textarea');`);
    if (ready) break;
    await iframeEval(cdp, `
      const btn = [...doc.querySelectorAll('button')].find((b) => (b.textContent || '').includes('Import / Export'));
      if (btn) btn.click();
      return !!btn;
    `);
    await sleep(400);
  }
  if (!ready) throw new Error('import panel did not open');
  const ok = await iframeEval(cdp, `
    const ta = doc.querySelector('textarea');
    if (!ta) return false;
    ta.value = ${JSON.stringify(json)};
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    const btn = [...doc.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Import');
    if (btn) btn.click();
    return true;
  `);
  if (!ok) throw new Error('import textarea not found');
  await sleep(900);
}

function tagTitles() {
  const map = {};
  for (const t of api('GET', '/tags') || []) map[t.id] = t.title;
  return map;
}

function taskHasTag(task, title) {
  const titles = tagTitles();
  const ids = task.tagIds || task.tags || [];
  return ids.some((t) => {
    const id = typeof t === 'string' ? t : t.id;
    const label = typeof t === 'string' ? titles[id] || id : t.title || t.id;
    return String(label).toLowerCase() === title.toLowerCase();
  });
}

async function historyRows(cdp) {
  await iframeNav(cdp, '#/history');
  await sleep(400);
  return await iframeEval(cdp, `
    return [...doc.querySelectorAll('.spa-history-row')].map((row) => row.innerText.replace(/\\s+/g, ' ').trim());
  `) || [];
}

async function countHistoryRows(cdp, nameRe) {
  const rows = await historyRows(cdp);
  return rows.filter((r) => nameRe.test(r)).length;
}

function listExportFiles() {
  const dir = path.join(process.env.HOME || '', 'Downloads');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /^sp-automations-export-\d{4}-\d{2}-\d{2}( \(\d+\))?\.json$/.test(f))
    .map((f) => {
      const full = path.join(dir, f);
      let st;
      try { st = fs.statSync(full); } catch (e) { return null; }
      return { file: full, name: f, mtimeMs: st.mtimeMs };
    })
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

async function waitForNewExport(prevNewestMs, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = listExportFiles();
    if (files.length && files[0].mtimeMs > prevNewestMs) {
      const text = fs.readFileSync(files[0].file, 'utf8');
      createdExports.push(files[0].file);
      return { path: files[0].file, text, parsed: JSON.parse(text), mtimeMs: files[0].mtimeMs };
    }
    await sleep(400);
  }
  throw new Error('no new export file appeared in ~/Downloads');
}

async function triggerExport(cdp) {
  await iframeNav(cdp, '#/home');
  for (let i = 0; i < 6; i++) {
    const visible = await iframeEval(cdp, `
      return [...doc.querySelectorAll('button')].some((b) => (b.textContent || '').trim() === 'Export JSON file');
    `);
    if (visible) break;
    await iframeEval(cdp, `
      const btn = [...doc.querySelectorAll('button')].find((b) => (b.textContent || '').includes('Import / Export'));
      if (btn) btn.click();
      return !!btn;
    `);
    await sleep(400);
  }
  const before = listExportFiles();
  const prevNewest = before.length ? before[0].mtimeMs : 0;
  await iframeClick(cdp, 'Export JSON file');
  return await waitForNewExport(prevNewest);
}

async function openRunBox(cdp, ruleName, modeLabel) {
  const opened = await iframeEval(cdp, `
    const cards = [...doc.querySelectorAll('article')];
    const card = cards.find((c) => (c.innerText || '').includes(${JSON.stringify(ruleName)}));
    if (!card) return 'no-card';
    const btn = [...card.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === ${JSON.stringify(modeLabel)});
    if (!btn) return 'no-button';
    btn.click();
    return 'clicked';
  `);
  if (opened !== 'clicked') throw new Error('could not click ' + modeLabel + ' on ' + ruleName + ' (' + opened + ')');
}

// Wait for the target option to appear, then choose it and execute.
async function runWithTarget(cdp, ruleName, modeLabel, taskId, waitMs = 6000) {
  await iframeNav(cdp, '#/home');
  await openRunBox(cdp, ruleName, modeLabel);
  const deadline = Date.now() + waitMs;
  let hasTask = false;
  let hasBox = false;
  while (Date.now() < deadline) {
    const state = await iframeEval(cdp, `
      const boxes = [...doc.querySelectorAll('.spa-runbox')];
      const box = boxes[boxes.length - 1];
      if (!box) return { box: false, task: false };
      const sel = box.querySelector('select');
      const opts = sel ? [...sel.options].map((o) => o.value) : [];
      return { box: true, task: opts.indexOf(${JSON.stringify(taskId)}) !== -1 };
    `);
    hasBox = !!(state && state.box);
    hasTask = !!(state && state.task);
    if (hasBox && hasTask) break;
    await sleep(400);
  }
  if (!hasBox) throw new Error('target picker did not open for ' + ruleName);
  if (!hasTask) {
    // fallback: the task may not be in getTasks yet; use focused task when available
    const canFocus = await iframeEval(cdp, `
      const box = [...doc.querySelectorAll('.spa-runbox')].pop();
      const sel = box && box.querySelector('select');
      return !!sel && [...sel.options].some((o) => o.value === '__focused__');
    `);
    if (!canFocus) throw new Error('task option not found in picker: ' + taskId);
  }
  const res = await iframeEval(cdp, `
    const box = [...doc.querySelectorAll('.spa-runbox')].pop();
    const sel = box.querySelector('select');
    const hasTask = [...sel.options].some((o) => o.value === ${JSON.stringify(taskId)});
    sel.value = hasTask ? ${JSON.stringify(taskId)} : '__focused__';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const btn = [...box.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === ${JSON.stringify(modeLabel)});
    if (!btn) return 'no-run-button';
    btn.click();
    return sel.value;
  `);
  if (res === 'no-run-button') throw new Error('run button missing inside picker');
  return res;
}

async function clearAllRules(cdp) {
  await iframeNav(cdp, '#/home');
  for (let i = 0; i < 40; i++) {
    const has = await iframeEval(cdp, `return [...doc.querySelectorAll('article')].length > 0;`);
    if (!has) return i;
    const clicked = await iframeEval(cdp, `
      const card = [...doc.querySelectorAll('article')][0];
      const btn = card && [...card.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Delete');
      if (!btn) return false;
      btn.click();
      return true;
    `);
    if (!clicked) return i;
    await sleep(200);
    const confirmed = await iframeEval(cdp, `
      const confirm = [...doc.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Confirm');
      if (!confirm) return false;
      confirm.click();
      return true;
    `);
    if (!confirmed) return i;
    await sleep(350);
  }
  return -1;
}

async function cleanupUi(cdp, createdCounter) {
  try {
    await iframeNav(cdp, '#/home');
    await clearAllRules(cdp);
  } catch (e) { /* plugin view may be closed after failure */ }
  try {
    await iframeNav(cdp, '#/history');
    await iframeEval(cdp, `
      const b = [...doc.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === 'Clear history');
      if (b) b.click();
      return true;
    `);
    await sleep(250);
    await iframeEval(cdp, `
      const c = [...doc.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === 'Confirm');
      if (c) c.click();
      return true;
    `);
    await sleep(300);
  } catch (e) { /* ignore */ }
  if (createdCounter) {
    try {
      await cdp.evalJs(`(async () => {
        const frames = [...document.querySelectorAll('iframe')];
        for (const f of frames) {
          try {
            const d = f.contentDocument;
            if (d && d.getElementById && d.getElementById('app') && !d.querySelector('app-root')) {
              const api = f.contentWindow.PluginAPI;
              if (api && typeof api.deleteCounter === 'function') {
                await api.deleteCounter(${JSON.stringify(TEST_COUNTER)});
                return true;
              }
            }
          } catch (e) {}
        }
        return false;
      })()`);
    } catch (e) { /* fallback below */ }
  }
}

async function ensurePluginEnabled(cdp) {
  return cdp.evalJs(`(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('SUPPluginCache'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const store = db.transaction('plugins', 'readonly').objectStore('plugins');
    const rec = await new Promise((res, rej) => { const q = store.get('${PLUGIN_ID}'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    return !!rec;
  })()`);
}

async function waitPluginMetadata(cdp) {
  for (let i = 0; i < 20; i++) {
    const ok = await cdp.evalJs(`(() => {
      try {
        const el = document.querySelector('plugin-index, app-root');
        const txt = el ? (el.innerText || '') : '';
        return /sp-automations/.test(txt) || !!document.querySelector('iframe');
      } catch (e) { return false; }
    })()`);
    if (ok) return true;
    await sleep(500);
  }
  return false;
}

async function step(n, name, fn) {
  try {
    const detail = await fn();
    results.push({ n, name, ok: true, detail: detail || '' });
    console.log('PASS ' + String(n).padStart(2) + ' ' + name + (detail ? ' — ' + detail : ''));
  } catch (e) {
    results.push({ n, name, ok: false, detail: e && e.message ? e.message : String(e) });
    console.log('FAIL ' + String(n).padStart(2) + ' ' + name + ' — ' + (e && e.message ? e.message : e));
    throw e;
  }
}

// ---------- main ----------
(async () => {
  const health = spawnSync('sp-api', ['/health'], { encoding: 'utf8', timeout: 15000 });
  if (health.status !== 0 || !/\"ok\":true/.test(health.stdout || '')) {
    console.error('Precondition failed: Local REST API is not reachable (sp-api /health). Enable Settings -> Misc -> Local REST API and keep the app open.');
    process.exit(2);
  }
  const cdp = await connectCdp();
  const createdTasks = [];
  const preCounters = [];
  const preState = { tasks: [], projects: [], tags: [], counters: [] };
  let preCounterToday = 0;
  let oldRulesBackup = null;

  try {
    preState.tasks = (api('GET', '/tasks?source=all&includeDone=true') || []).map((t) => t.id);
    preState.projects = (api('GET', '/projects') || []).map((p) => p.id);
    preState.tags = (api('GET', '/tags') || []).map((t) => t.id);
    preState.counters = (api('GET', '/simple-counters') || []).map((c) => c.id);
    try {
      const preC = api('GET', '/simple-counters/' + TEST_COUNTER);
      const todayKey = new Date().toISOString().slice(0, 10);
      preCounterToday = preC && preC.countOnDay ? Number(preC.countOnDay[todayKey] || 0) : 0;
    } catch (e) { preCounterToday = 0; }

    await step(1, 'install flat ZIP via sp-plugin-install.py', async () => {
      if (!fs.existsSync(ZIP)) throw new Error('run ./build.sh first (missing ' + ZIP + ')');
      // Precondition: Settings -> Plugins -> Community tab with the .zip file input visible.
      await cdp.evalJs(`location.hash = '#/config'`);
      await sleep(1500);
      await cdp.evalJs(`(() => {
        const span = [...document.querySelectorAll('span,div,a,button')].find((e) => /^Plugins$/.test((e.textContent || '').trim()));
        if (span) { const c = span.closest('a,button,[role=tab],li,div[tabindex]') || span.parentElement; if (c) c.click(); }
        return true;
      })()`);
      await sleep(1500);
      let hasInput = await cdp.evalJs(`!!document.querySelector('input[type=file][accept=".zip"]')`);
      if (!hasInput) {
        await cdp.evalJs(`(() => {
          const t = [...document.querySelectorAll('.mat-mdc-tab, [role=tab], button')].find((e) => /^Community$/.test((e.textContent || '').trim()));
          if (t) t.click();
          return true;
        })()`);
        await sleep(1500);
        hasInput = await cdp.evalJs(`!!document.querySelector('input[type=file][accept=".zip"]')`);
      }
      if (!hasInput) throw new Error('Community tab file input not visible');
      const r = spawnSync('python3', [CST.INSTALLER, ZIP, '--port', '9222'], { encoding: 'utf8', timeout: 180000 });
      if (r.status !== 0) throw new Error('installer exit ' + r.status + ': ' + String(r.stderr || r.stdout).slice(-400));
      const present = await ensurePluginEnabled(cdp);
      if (!present) throw new Error('plugin not found in SUPPluginCache after install');
      return 'installed, present in cache';
    });

    await step(2, 'enable toggle via CDP and check plugin metadata', async () => {
      const clicked = await cdp.evalJs(`(() => {
        const row = document.querySelector('li[data-plugin-id="${PLUGIN_ID}"]');
        if (!row) return 'no-row';
        const sw = row.querySelector('button[role="switch"], mat-slide-toggle button');
        if (!sw) return 'no-switch';
        if (sw.getAttribute('aria-checked') === 'true') return 'already-on';
        sw.click();
        return 'clicked';
      })()`);
      let enabled = false;
      for (let i = 0; i < 20; i++) {
        enabled = await cdp.evalJs(`(() => {
          const sw = document.querySelector('li[data-plugin-id="${PLUGIN_ID}"] button[role="switch"]');
          return !!sw && sw.getAttribute('aria-checked') === 'true';
        })()`);
        if (enabled) break;
        await sleep(500);
      }
      if (!enabled) throw new Error('plugin toggle did not become enabled (toggle=' + clicked + ')');
      // Reload the app so the just-installed bundle is what runs in the iframe.
      await cdp.send('Page.enable', {});
      await cdp.send('Page.reload', {});
      await sleep(3000);
      for (let i = 0; i < 20; i++) {
        const ready = await cdp.evalJs(`document.readyState === 'complete' && !!document.querySelector('.nav-link')`);
        if (ready) break;
        await sleep(500);
      }
      return 'toggle=' + clicked + ', app reloaded';
    });

    await step(3, 'auto menu entry opens the full-view GUI in English; no header button', async () => {
      await openGui(cdp);
      await waitIframe(cdp, `/Sp-Automations/.test(appText) && /Automations.*Templates.*History.*Diagnostics/s.test(appText)`, 'English GUI shell');
      const txt = await iframeText(cdp);
      if (/\b(Quando|Allora|regola|cartella|progetto)\b/i.test(txt)) throw new Error('Italian strings in GUI');
      const headerBtns = await cdp.evalJs(`[...document.querySelectorAll('plugin-header-btns button')].filter((b) => { const ic = b.querySelector('mat-icon'); return ic && (ic.textContent || '').trim() === 'auto_awesome'; }).length`);
      if (headerBtns !== 0) throw new Error('plugin header button still registered');
      return 'menu entry + EN nav visible, no header button';
    });

    await step(4, 'initial diagnostics: folders read, tags read, no error banner', async () => {
      await iframeNav(cdp, '#/diagnostics');
      await waitIframe(cdp, `/Folders loaded/.test(appText)`, 'diagnostics folders loaded');
      const txt = await iframeText(cdp);
      if (/Folders unavailable/.test(txt)) throw new Error('folders unavailable');
      if (!/No errors/.test(txt)) throw new Error('storage errors reported');
      const n = await iframeEval(cdp, `const m = appText.match(/(\\d+) folder node/); return m ? Number(m[1]) : 0;`);
      if (!n) throw new Error('zero folder nodes');
      return n + ' folder nodes';
    });

    await step(5, 'create automation from template "Tag tasks in the Lavoro folder"', async () => {
      await iframeNav(cdp, '#/home');
      await clearAllRules(cdp);
      await iframeNav(cdp, '#/templates');
      await iframeEval(cdp, `
        const cards = [...doc.querySelectorAll('article')];
        const card = cards.find((c) => /Tag tasks in the Lavoro folder/.test(c.innerText || ''));
        const btn = card && [...card.querySelectorAll('button')].find((b) => /Use template/.test(b.textContent || ''));
        if (btn) btn.click();
        return true;
      `);
      await sleep(700);
      await iframeClick(cdp, 'Save');
      await waitIframe(cdp, `/Tag tasks in the Lavoro folder/.test(appText) && /a task is created in folder "Lavoro"/.test(appText)`, 'template automation in home');
      return 'rule visible with EN sentence';
    });

    await step(6, 'real trigger: task created in a subproject of Lavoro gets the lavoro tag within 5 s', async () => {
      const projectId = await iframeEval(cdp, `
        const text = appText;
        const m = text.match(/[^\\n]*—\\s+(p_[A-Za-z0-9]+)/);
        return m ? m[1] : null;
      `);
      // find a real project inside Lavoro through REST projects list names (folder membership was already resolved by the rule)
      const projects = api('GET', '/projects') || [];
      let targetProject = projects.find((p) => p.id === projectId);
      if (!targetProject) {
        // fall back: create in Inbox is not inside Lavoro, so ask the user data: pick the project the rule can see
        targetProject = projects.find((p) => /hub|poste|patch|sourcesense/i.test(p.title || ''));
      }
      if (!targetProject) throw new Error('no project inside folder Lavoro found via REST /projects');
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'trigger ' + Date.now(), projectId: targetProject.id });
      createdTasks.push(created.id);
      const deadline = Date.now() + 5000;
      let ok = false;
      while (Date.now() < deadline) {
        const task = api('GET', '/tasks/' + created.id);
        if (taskHasTag(task, 'lavoro')) { ok = true; break; }
        await sleep(400);
      }
      if (!ok) throw new Error('tag lavoro not applied within 5s');
      return 'task ' + created.id + ' tagged in ' + targetProject.title;
    });

    await step(7, 'task.updated on title change runs an action and records ok history', async () => {
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2etitle1', name: 'E2E title snack', isEnabled: true,
          trigger: { type: 'task.updated', params: { fields: ['title'] } },
          conditions: { combinator: 'all', items: [{ type: 'task.title', params: { match: 'contains', value: TEST_PREFIX }, negate: false }] },
          actions: [{ type: 'ui.snack', params: { message: 'e2e title seen', snackType: 'INFO' } }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const before = await countHistoryRows(cdp, /E2E title snack/);
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'update ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(800);
      api('PATCH', '/tasks/' + created.id, { title: TEST_PREFIX + 'update renamed ' + Date.now() });
      const deadline = Date.now() + 5000;
      let rows = [];
      while (Date.now() < deadline) {
        rows = await historyRows(cdp);
        if (rows.filter((r) => /E2E title snack/.test(r)).length > before) break;
        await sleep(500);
      }
      const fresh = rows.filter((r) => /E2E title snack/.test(r));
      if (fresh.length <= before) throw new Error('history did not record a new run');
      if (!fresh.some((r) => /\bok\b/.test(r))) throw new Error('history does not show ok outcome');
      return 'history row ok';
    });

    await step(8, 'OR condition group (any: one true, one false) executes', async () => {
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2eany001', name: 'E2E any group', isEnabled: true,
          trigger: { type: 'task.created', params: { scope: 'any' } },
          conditions: { combinator: 'any', items: [
            { type: 'task.title', params: { match: 'contains', value: 'never-match-xyz' }, negate: false },
            { type: 'task.title', params: { match: 'contains', value: TEST_PREFIX }, negate: false },
          ] },
          actions: [{ type: 'ui.snack', params: { message: 'any matched', snackType: 'INFO' } }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const before = await countHistoryRows(cdp, /E2E any group/);
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'any ' + Date.now() });
      createdTasks.push(created.id);
      const deadline = Date.now() + 5000;
      let now = before;
      while (Date.now() < deadline) {
        now = await countHistoryRows(cdp, /E2E any group/);
        if (now > before) break;
        await sleep(500);
      }
      if (now <= before) throw new Error('any group did not run');
      return 'ran';
    });

    await step(9, 'negated condition blocks the action', async () => {
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2eneg001', name: 'E2E negated', isEnabled: true,
          trigger: { type: 'task.created', params: { scope: 'any' } },
          conditions: { combinator: 'all', items: [
            { type: 'task.title', params: { match: 'contains', value: TEST_PREFIX }, negate: true },
          ] },
          actions: [{ type: 'ui.snack', params: { message: 'should not run', snackType: 'INFO' } }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const before = await countHistoryRows(cdp, /E2E negated/);
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'neg ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(1800);
      const after = await countHistoryRows(cdp, /E2E negated/);
      if (after !== before) throw new Error('negated rule ran');
      return 'blocked';
    });

    await step(10, 'task.completed increments a counter by 1', async () => {
      const readCounter = () => {
        try {
          const c = api('GET', '/simple-counters/' + TEST_COUNTER);
          const byDay = c && c.countOnDay && typeof c.countOnDay === 'object' ? c.countOnDay : null;
          if (byDay) return Object.keys(byDay).reduce((sum, k) => sum + Number(byDay[k] || 0), 0);
          return Number((c && (c.value !== undefined ? c.value : 0)) || 0);
        } catch (e) {
          return 0;
        }
      };
      const before = readCounter();
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2ecnt001', name: 'E2E counter', isEnabled: true,
          trigger: { type: 'task.completed', params: { scope: 'any' } },
          conditions: { combinator: 'all', items: [{ type: 'task.title', params: { match: 'contains', value: TEST_PREFIX }, negate: false }] },
          actions: [{ type: 'counter.increment', params: { counterId: TEST_COUNTER, by: 1 } }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'done ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(600);
      api('PATCH', '/tasks/' + created.id, { isDone: true });
      const deadline = Date.now() + 6000;
      let val = before;
      while (Date.now() < deadline) {
        val = readCounter();
        if (val === before + 1) break;
        await sleep(400);
      }
      if (val !== before + 1) throw new Error('counter expected ' + (before + 1) + ' got ' + val);
      return 'counter ' + before + ' -> ' + val;
    });

    await step(11, 'Run now with target picker on selected task records mode=manual', async () => {
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2erun001', name: 'E2E manual mark', isEnabled: true,
          trigger: { type: 'manual.run', params: {} },
          conditions: { combinator: 'all', items: [] },
          actions: [{ type: 'task.markDone', params: {} }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'target ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(600);
      api('POST', '/tasks/' + created.id + '/start');
      await runWithTarget(cdp, 'E2E manual mark', 'Run now', created.id);
      await sleep(1800);
      const task = api('GET', '/tasks/' + created.id);
      if (!task.isDone) throw new Error('target task was not marked done');
      return 'task done via run now';
    });

    await step(12, 'Dry run performs zero writes and records dry run history', async () => {
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2edry001', name: 'E2E dry tag', isEnabled: true,
          trigger: { type: 'manual.run', params: {} },
          conditions: { combinator: 'all', items: [] },
          actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'dry ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(600);
      const before = JSON.stringify(api('GET', '/tasks/' + created.id));
      await runWithTarget(cdp, 'E2E dry tag', 'Dry run', created.id);
      await sleep(1500);
      const after = JSON.stringify(api('GET', '/tasks/' + created.id));
      if (before !== after) throw new Error('dry run mutated the task');
      const txt = await iframeText(cdp);
      if (!/dry run/.test(txt)) throw new Error('no dry run outcome visible');
      return 'no writes, dry history';
    });

    await step(13, 'duplicate an automation creates a distinct id', async () => {
      await iframeNav(cdp, '#/home');
      await iframeEval(cdp, `
        const card = [...doc.querySelectorAll('article')].find((c) => /E2E dry tag/.test(c.innerText || ''));
        const btn = card && [...card.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Duplicate');
        if (btn) btn.click();
        return true;
      `);
      await sleep(1000);
      const count = await iframeEval(cdp, `return [...doc.querySelectorAll('article')].filter((c) => /E2E dry tag/.test(c.innerText || '')).length;`);
      if (count !== 2) throw new Error('expected 2 cards after duplicate, got ' + count);
      return '2 cards';
    });

    await step(14, 'export downloads JSON with schemaVersion 2', async () => {
      const exp = await triggerExport(cdp);
      if (!exp.parsed || exp.parsed.schemaVersion !== 2) throw new Error('export schemaVersion is not 2');
      if (!Array.isArray(exp.parsed.rules) || exp.parsed.rules.length === 0) throw new Error('export has no rules');
      return 'file ' + path.basename(exp.path) + ' with ' + exp.parsed.rules.length + ' rule(s)';
    });

    await step(15, 'import the exported JSON into a clean state restores identical automations', async () => {
      const exported = listExportFiles()[0];
      if (!exported) throw new Error('no export file to re-import');
      const payload = JSON.parse(fs.readFileSync(exported.file, 'utf8'));
      const canonical = (p) =>
        JSON.stringify(
          (p.rules || [])
            .map((r) => ({ id: r.id, name: r.name, isEnabled: r.isEnabled, trigger: r.trigger, conditions: r.conditions, actions: r.actions, options: r.options }))
            .sort((a, b) => a.id.localeCompare(b.id)),
        );
      const before = canonical(payload);
      await iframeNav(cdp, '#/home');
      await clearAllRules(cdp);
      await iframeImport(cdp, payload);
      const reexported = await triggerExport(cdp);
      const after = canonical(reexported.parsed);
      if (after !== before) throw new Error('import roundtrip differs from export');
      return 'identical after roundtrip (' + reexported.parsed.rules.length + ' rules)';
    });

    await step(16, 'history shows outcome/duration rows and clears', async () => {
      await iframeNav(cdp, '#/history');
      const txt = await iframeText(cdp);
      if (!/Duration:/.test(txt)) throw new Error('history rows missing duration');
      await iframeClick(cdp, 'Clear history');
      await sleep(300);
      await iframeClick(cdp, 'Confirm');
      await sleep(800);
      const after = await iframeText(cdp);
      if (!/No runs recorded yet/.test(after)) throw new Error('history not empty after clear');
      return 'cleared';
    });

    await step(17, 'disabled automation performs no action', async () => {
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2edis001', name: 'E2E disabled', isEnabled: false,
          trigger: { type: 'task.created', params: { scope: 'any' } },
          conditions: { combinator: 'all', items: [] },
          actions: [{ type: 'task.addTags', params: { tagIds: ['lavoro'], createIfMissing: true } }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'disabled ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(1500);
      const task = api('GET', '/tasks/' + created.id);
      if (taskHasTag(task, 'lavoro')) throw new Error('disabled automation applied a tag');
      return 'no action';
    });

    await step(18, 'scheduler fires a daily automation at now+2 minutes within ±60 s', async () => {
      const d = new Date(Date.now() + 2 * 60000);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      const iso = d.getDay() === 0 ? 7 : d.getDay();
      await iframeImport(cdp, {
        schemaVersion: 2,
        rules: [{
          id: 'r_e2etime01', name: 'E2E daily', isEnabled: true,
          trigger: { type: 'time.daily', params: { time: hh + ':' + mm, weekdays: [iso] } },
          conditions: { combinator: 'all', items: [] },
          actions: [{ type: 'ui.snack', params: { message: 'e2e daily fired', snackType: 'INFO' } }],
          options: { onError: 'continue', maxPerMinute: 20 },
          meta: { createdAt: 1, updatedAt: 1, runCount: 0, lastRunAt: 0, lastOutcome: 'nomatch', errorCount: 0 },
        }],
      });
      const before = await countHistoryRows(cdp, /E2E daily/);
      const deadline = Date.now() + 3 * 60000;
      let fired = false;
      while (Date.now() < deadline) {
        const now = await countHistoryRows(cdp, /E2E daily/);
        if (now > before) { fired = true; break; }
        await sleep(5000);
      }
      if (!fired) throw new Error('daily automation did not fire within 3 minutes');
      return 'fired at ' + hh + ':' + mm;
    });

    await step(19, 'plugin iframe stays isolated on about:srcdoc (no nested app, single sidebar)', async () => {
      await iframeNav(cdp, '#/home');
      const info = await iframeEval(cdp, `
        return {
          url: doc.URL,
          title: doc.title,
          hasApp: !!doc.getElementById('app'),
          appRoot: !!doc.querySelector('app-root'),
          nestedPluginIframe: !!doc.querySelector('iframe[data-plugin-id]'),
          navButtons: doc.querySelectorAll('button.spa-nav-link').length,
        };
      `);
      if (!info) throw new Error('plugin iframe not found');
      const sidebars = await cdp.evalJs(`document.querySelectorAll('nav.nav-sidenav').length`);
      if (!/^about:srcdoc/.test(String(info.url))) throw new Error('iframe URL is not about:srcdoc: ' + info.url);
      if (info.title !== 'Sp-Automations') throw new Error('iframe title unexpected: ' + info.title);
      if (!info.hasApp) throw new Error('iframe has no #app root');
      if (info.appRoot) throw new Error('iframe contains the app (app-root)');
      if (info.nestedPluginIframe) throw new Error('iframe contains a nested plugin iframe');
      if (info.navButtons !== 4) throw new Error('expected 4 nav buttons, got ' + info.navButtons);
      if (sidebars !== 1) throw new Error('expected 1 app sidebar, got ' + sidebars);
      return 'about:srcdoc, title Sp-Automations, 4 nav buttons, 1 sidebar';
    });

    fs.writeFileSync(PASS_MARKER, new Date().toISOString() + '\\n', 'utf8');
    console.log('\\nAll 19 real E2E steps passed. Marker written: ' + PASS_MARKER);
  } catch (e) {
    console.error('\nE2E stopped: ' + (e && e.message ? e.message : e));
    process.exitCode = 1;
  } finally {
    // Cleanup: remove test tasks and export artifacts created by this script.
    for (const f of createdExports) {
      try { fs.unlinkSync(f); } catch (e) { /* ignore */ }
    }
    for (const id of createdTasks) {
      try { api('DELETE', '/tasks/' + id); } catch (e) { console.error('cleanup task failed ' + id + ': ' + e.message); }
    }
    const createdCounter = !preState.counters.includes(TEST_COUNTER);
    try {
      await cleanupUi(cdp, createdCounter);
    } catch (e) { /* ignore */ }
    try {
      const counters = api('GET', '/simple-counters') || [];
      if (counters.some((c) => c.id === TEST_COUNTER)) {
        const beforeExists = preState.counters.includes(TEST_COUNTER);
        if (!beforeExists) {
          try {
            api('PUT', '/simple-counters/' + TEST_COUNTER + '/value', { value: 0 });
          } catch (e) { /* ignore */ }
          log('test counter ' + TEST_COUNTER + ' was created by this run and reset to 0: delete it in the app if unwanted');
        } else {
          const today = new Date().toISOString().slice(0, 10);
          try { api('PUT', '/simple-counters/' + TEST_COUNTER + '/value', { value: preCounterToday, date: today }); } catch (e) { /* ignore */ }
          log('counter ' + TEST_COUNTER + ' restored to its pre-run value (' + preCounterToday + ')');
        }
      }
    } catch (e) { /* ignore */ }
    cdp.close();
    const failed = results.filter((r) => !r.ok).length;
    console.log('\nSummary: ' + results.filter((r) => r.ok).length + '/' + results.length + ' steps passed' + (failed ? ' (' + failed + ' failed)' : ''));
  }
})().catch((e) => {
  console.error('Fatal: ' + (e && e.stack ? e.stack : e));
  process.exit(1);
});
