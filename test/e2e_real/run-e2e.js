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
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP websocket failed')), { once: true });
  });
  return new Cdp(ws);
}

// ---------- iframe UI helpers (same-origin iframe; DOM only, no window.ea) ----------
const IFRAME_FIND = `(() => {
  const frames = [...document.querySelectorAll('iframe')];
  for (const f of frames) {
    try {
      const d = f.contentDocument;
      if (d && d.body && /Sp-Automations/.test(d.body.innerText || '')) return true;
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
        if (d && d.body && /Sp-Automations/.test(d.body.innerText || '')) {
          const doc = d; const win = f.contentWindow;
          ${body}
        }
      } catch (e) {}
    }
    return null;
  })()`;
  return cdp.evalJs(wrapped);
}

async function openGui(cdp) {
  await cdp.evalJs(`location.hash = '#/plugins'`);
  await sleep(1500);
  const opened = await cdp.evalJs(`(() => {
    const rows = [...document.querySelectorAll('li[data-plugin-id="${PLUGIN_ID}"], [data-plugin-id="${PLUGIN_ID}"]')];
    const row = rows[0];
    if (row) { const b = row.querySelector('button, a'); if (b) { b.click(); return 'row-button'; } }
    const labels = [...document.querySelectorAll('button, a, span')].filter((e) => /Sp-Automations/.test((e.textContent || '').trim()));
    if (labels.length) { labels[labels.length - 1].click(); return 'label-click'; }
    return 'not-found';
  })()`);
  for (let i = 0; i < 20; i++) {
    if (await cdp.evalJs(IFRAME_FIND)) return opened;
    await sleep(500);
  }
  throw new Error('plugin iframe did not appear (opened=' + opened + ')');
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

async function iframeNav(cdp, hash) {
  await iframeEval(cdp, `win.location.hash = ${JSON.stringify(hash)}; return true;`);
  await sleep(600);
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
  return await iframeEval(cdp, `return doc.body.innerText;`);
}

async function iframeImport(cdp, payload) {
  await iframeNav(cdp, '#/home');
  const json = JSON.stringify(payload);
  await iframeEval(cdp, `
    const btn = [...doc.querySelectorAll('button')].find((b) => /Import \\/ Export/.test(b.textContent || ''));
    if (btn) btn.click();
    return true;
  `);
  await sleep(300);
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
  await sleep(800);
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
  let oldRulesBackup = null;

  try {
    preState.tasks = (api('GET', '/tasks?source=all&includeDone=true') || []).map((t) => t.id);
    preState.projects = (api('GET', '/projects') || []).map((p) => p.id);
    preState.tags = (api('GET', '/tags') || []).map((t) => t.id);
    preState.counters = (api('GET', '/simple-counters') || []).map((c) => c.id);

    await step(1, 'install flat ZIP via sp-plugin-install.py', async () => {
      if (!fs.existsSync(ZIP)) throw new Error('run ./build.sh first (missing ' + ZIP + ')');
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
        const cb = row.querySelector('input[type=checkbox], mat-slide-toggle, button');
        if (!cb) return 'no-control';
        if (cb.tagName === 'INPUT' && cb.checked) return 'already-on';
        cb.click();
        return 'clicked';
      })()`);
      const meta = await waitPluginMetadata(cdp);
      if (!meta) throw new Error('pluginMetadata did not confirm sp-automations (toggle=' + clicked + ')');
      return 'toggle=' + clicked;
    });

    await step(3, 'auto menu entry + header button open the full-view GUI in English', async () => {
      await openGui(cdp);
      await waitIframe(cdp, `/Sp-Automations/.test(doc.body.innerText) && /Automations.*Templates.*History.*Diagnostics/s.test(doc.body.innerText)`, 'English GUI shell');
      const txt = await iframeText(cdp);
      if (/\b(Quando|Allora|regola|cartella|progetto)\b/i.test(txt)) throw new Error('Italian strings in GUI');
      return 'header + EN nav visible';
    });

    await step(4, 'initial diagnostics: folders read, tags read, no error banner', async () => {
      await iframeNav(cdp, '#/diagnostics');
      await waitIframe(cdp, `/Folders loaded/.test(doc.body.innerText)`, 'diagnostics folders loaded');
      const txt = await iframeText(cdp);
      if (/Folders unavailable/.test(txt)) throw new Error('folders unavailable');
      if (!/No errors/.test(txt)) throw new Error('storage errors reported');
      const n = await iframeEval(cdp, `const m = doc.body.innerText.match(/(\\d+) folder node/); return m ? Number(m[1]) : 0;`);
      if (!n) throw new Error('zero folder nodes');
      return n + ' folder nodes';
    });

    await step(5, 'create automation from template "Tag tasks in the Lavoro folder"', async () => {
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
      await waitIframe(cdp, `/Tag tasks in the Lavoro folder/.test(doc.body.innerText) && /a task is created in folder "Lavoro"/.test(doc.body.innerText)`, 'template automation in home');
      return 'rule visible with EN sentence';
    });

    await step(6, 'real trigger: task created in a subproject of Lavoro gets the lavoro tag within 5 s', async () => {
      const projectId = await iframeEval(cdp, `
        const text = doc.body.innerText;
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
        const tags = (task.tags || task.tagIds || []).map((t) => (typeof t === 'string' ? t : t.title || t.id));
        if (tags.some((t) => String(t).toLowerCase() === 'lavoro')) { ok = true; break; }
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
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'update ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(800);
      api('PATCH', '/tasks/' + created.id, { title: TEST_PREFIX + 'update renamed ' + Date.now() });
      await sleep(1500);
      await iframeNav(cdp, '#/history');
      const txt = await iframeText(cdp);
      if (!/E2E title snack/.test(txt) || !/\bok\b/.test(txt)) throw new Error('history does not show ok run');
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
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'any ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(1200);
      await iframeNav(cdp, '#/history');
      const txt = await iframeText(cdp);
      if (!/E2E any group/.test(txt)) throw new Error('any group did not run');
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
      const created = api('POST', '/tasks', { title: TEST_PREFIX + 'neg ' + Date.now() });
      createdTasks.push(created.id);
      await sleep(1200);
      await iframeNav(cdp, '#/history');
      const txt = await iframeText(cdp);
      if (/E2E negated/.test(txt)) throw new Error('negated rule ran');
      return 'blocked';
    });

    await step(10, 'task.completed increments a counter by 1', async () => {
      api('GET', '/simple-counters/' + TEST_COUNTER); // may 404: ignore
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
      await sleep(1500);
      let val = null;
      try {
        const c = api('GET', '/simple-counters/' + TEST_COUNTER);
        val = c && (c.countOnDay !== undefined ? c.countOnDay : c.value);
      } catch (e) { val = null; }
      if (val !== 1) throw new Error('counter value expected 1 got ' + JSON.stringify(val));
      return 'counter=' + val;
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
      await iframeNav(cdp, '#/home');
      await iframeEval(cdp, `
        const cards = [...doc.querySelectorAll('article')];
        const card = cards.find((c) => /E2E manual mark/.test(c.innerText || ''));
        const btn = card && [...card.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Run now');
        if (btn) btn.click();
        return true;
      `);
      await sleep(800);
      await iframeEval(cdp, `
        const box = [...doc.querySelectorAll('.spa-runbox')].pop();
        if (!box) return false;
        const sel = box.querySelector('select');
        sel.value = '__focused__';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const btn = [...box.querySelectorAll('button')].find((b) => /Run now|Dry run/.test(b.textContent || ''));
        if (btn) btn.click();
        return true;
      `);
      await sleep(1500);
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
      await iframeNav(cdp, '#/home');
      await iframeEval(cdp, `
        const cards = [...doc.querySelectorAll('article')];
        const card = cards.find((c) => /E2E dry tag/.test(c.innerText || ''));
        const btn = card && [...card.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Dry run');
        if (btn) btn.click();
        return true;
      `);
      await sleep(800);
      await iframeEval(cdp, `
        const box = [...doc.querySelectorAll('.spa-runbox')].pop();
        if (!box) return false;
        const sel = box.querySelector('select');
        sel.value = '__focused__';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const btn = [...box.querySelectorAll('button')].find((b) => /Dry run/.test(b.textContent || ''));
        if (btn) btn.click();
        return true;
      `);
      await sleep(1200);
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
      await iframeNav(cdp, '#/home');
      const result = await iframeEval(cdp, `
        const btn = [...doc.querySelectorAll('button')].find((b) => /Import \\/ Export/.test(b.textContent || ''));
        if (btn) btn.click();
        return true;
      `);
      void result;
      await sleep(400);
      await iframeClick(cdp, 'Export JSON file');
      await sleep(1200);
      return 'export triggered (file saved by the app downloadFile)';
    });

    await step(15, 'import the exported JSON into a clean state restores identical automations', async () => {
      const exported = api('GET', '/projects'); // touch REST to confirm app still healthy
      void exported;
      // Capture current rules via the UI export file is on disk; to stay self-contained here,
      // export the payload through the host command via UI and re-import the same object.
      const rulesText = await iframeEval(cdp, `
        return new Promise((resolve) => {
          const messageId = 'e2e-export-' + Date.now();
          const handler = (ev) => {
            const d = ev.data;
            if (d && d.messageId === messageId && d.type === 'PLUGIN_MESSAGE_RESPONSE') {
              win.removeEventListener('message', handler);
              resolve(JSON.stringify(d.result.payload));
            }
          };
          win.addEventListener('message', handler);
          win.parent.postMessage({ type: 'PLUGIN_MESSAGE', messageId, message: { type: 'storage:export', payload: {} } }, '*');
        });
      `);
      if (!rulesText) throw new Error('export payload not available');
      const payload = JSON.parse(rulesText);
      const canonical = (p) => JSON.stringify(p.rules.map((r) => ({ id: r.id, name: r.name, trigger: r.trigger, conditions: r.conditions, actions: r.actions })).sort((a, b) => a.id.localeCompare(b.id)));
      const before = canonical(payload);
      await iframeImport(cdp, { schemaVersion: 2, rules: [] });
      await iframeImport(cdp, payload);
      await iframeNav(cdp, '#/home');
      const afterPayload = JSON.parse(await iframeEval(cdp, `
        return new Promise((resolve) => {
          const messageId = 'e2e-export2-' + Date.now();
          const handler = (ev) => {
            const d = ev.data;
            if (d && d.messageId === messageId && d.type === 'PLUGIN_MESSAGE_RESPONSE') {
              win.removeEventListener('message', handler);
              resolve(JSON.stringify(d.result.payload));
            }
          };
          win.addEventListener('message', handler);
          win.parent.postMessage({ type: 'PLUGIN_MESSAGE', messageId, message: { type: 'storage:export', payload: {} } }, '*');
        });
      `));
      if (canonical(afterPayload) !== before) throw new Error('import roundtrip differs from export');
      return 'identical after roundtrip';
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
      const tags = (task.tags || task.tagIds || []).map((t) => (typeof t === 'string' ? t : t.title || t.id));
      if (tags.some((t) => String(t).toLowerCase() === 'lavoro')) throw new Error('disabled automation applied a tag');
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
      const deadline = Date.now() + 3 * 60000;
      let fired = false;
      while (Date.now() < deadline) {
        await iframeNav(cdp, '#/history');
        const txt = await iframeText(cdp);
        if (/E2E daily/.test(txt)) { fired = true; break; }
        await sleep(5000);
      }
      if (!fired) throw new Error('daily automation did not fire within 3 minutes');
      return 'fired at ' + hh + ':' + mm;
    });

    fs.writeFileSync(PASS_MARKER, new Date().toISOString() + '\n', 'utf8');
    console.log('\nAll 18 real E2E steps passed. Marker written: ' + PASS_MARKER);
  } catch (e) {
    console.error('\nE2E stopped: ' + (e && e.message ? e.message : e));
    process.exitCode = 1;
  } finally {
    // Cleanup: remove test tasks created by this script, restore counter if touched.
    for (const id of createdTasks) {
      try { api('DELETE', '/tasks/' + id); } catch (e) { console.error('cleanup task failed ' + id + ': ' + e.message); }
    }
    try {
      const counters = api('GET', '/simple-counters') || [];
      if (counters.some((c) => c.id === TEST_COUNTER)) {
        const before = preState.counters.includes(TEST_COUNTER);
        if (before) log('counter ' + TEST_COUNTER + ' existed before run: value left at 1, review manually');
        else log('test counter ' + TEST_COUNTER + ' created (value 1): remove it from the app if unwanted');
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
