#!/usr/bin/env node
'use strict';

// Uninstall the legacy "sp-lavoro-auto-tags" plugin. NEVER runs automatically:
//   1. requires the real E2E run to have passed (test/e2e_real/.e2e-passed marker)
//   2. requires explicit confirmation: interactive prompt or `--yes`
//
// Usage: node test/e2e_real/uninstall-old.js [--yes] [--dry-run]

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const ROOT = path.join(__dirname, '..', '..');
const PASS_MARKER = path.join(__dirname, '.e2e-passed');
const CDP_URL = process.env.SP_CDP || 'http://127.0.0.1:9222';
const OLD_ID = /^sp-lavoro-auto-?tags$/;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function connectCdp() {
  let targets;
  try {
    const res = await fetch(CDP_URL + '/json/list');
    targets = (await res.json()).filter((t) => t.type === 'page');
  } catch (e) {
    throw new Error('CDP not reachable on ' + CDP_URL);
  }
  if (!targets.length) throw new Error('no page target on CDP');
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP websocket failed')), { once: true });
  });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) {
      const fn = pending.get(msg.id);
      pending.delete(msg.id);
      fn(msg);
    }
  });
  function send(method, params) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, (msg) => (msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)));
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  async function evalJs(expression) {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true, timeout: 30000 });
    if (res.exceptionDetails) throw new Error(String(res.exceptionDetails.text || 'eval failed'));
    return res.result ? res.result.value : undefined;
  }
  return { evalJs, close: () => ws.close() };
}

function confirm(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(String(answer).trim()));
    });
  });
}

(async () => {
  if (!fs.existsSync(PASS_MARKER)) {
    console.error('Refusing: real E2E has not passed yet (missing ' + PASS_MARKER + '). Run node test/e2e_real/run-e2e.js first.');
    process.exit(2);
  }
  const cdp = await connectCdp();
  try {
    const found = await cdp.evalJs(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('SUPPluginCache'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const store = db.transaction('plugins', 'readonly').objectStore('plugins');
      const keys = await new Promise((res, rej) => { const q = store.getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      return keys.filter((k) => /^sp-lavoro-auto-?tags$/.test(String(k)));
    })()`);
    const matches = (found || []).filter((id) => OLD_ID.test(String(id)));
    if (!matches.length) {
      console.log('No legacy plugin (sp-lavoro-auto-tags) found in SUPPluginCache; nothing to remove.');
      return;
    }
    console.log('Legacy plugin found: ' + matches.join(', '));
    if (process.argv.includes('--dry-run')) {
      console.log('--dry-run: no change made.');
      return;
    }
    if (!process.argv.includes('--yes')) {
      const ok = await confirm('Delete plugin(s) ' + matches.join(', ') + ' from Super Productivity? Type "yes" to confirm: ');
      if (!ok) {
        console.log('Aborted by user; legacy plugin kept.');
        process.exit(1);
      }
    }
    for (const id of matches) {
      const removed = await cdp.evalJs(`(async () => {
        const db = await new Promise((res, rej) => { const r = indexedDB.open('SUPPluginCache'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        return await new Promise((resolve, reject) => {
          const tx = db.transaction('plugins', 'readwrite');
          tx.objectStore('plugins').delete(${JSON.stringify(id)});
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      })()`);
      if (!removed) throw new Error('delete reported failure for ' + id);
      console.log('Deleted ' + id + ' from SUPPluginCache');
    }
    await sleep(800);
    const remaining = await cdp.evalJs(`(async () => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('SUPPluginCache'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const store = db.transaction('plugins', 'readonly').objectStore('plugins');
      const keys = await new Promise((res, rej) => { const q = store.getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      return keys.filter((k) => /^sp-lavoro-auto-?tags$/.test(String(k)));
    })()`);
    if ((remaining || []).length) throw new Error('legacy plugin still present after delete: ' + remaining.join(', '));
    console.log('Removal verified. Reload the app (Ctrl/Cmd+R) if the plugin list still shows it.');
  } finally {
    cdp.close();
  }
})().catch((e) => {
  console.error('uninstall-old failed: ' + (e && e.message ? e.message : e));
  process.exit(1);
});
