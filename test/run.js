'use strict';

// Zero-dependency test runner: discovers unit/*.test.js, static.test.js,
// e2e_node/*.test.js; each file exports `async (t) => {}` and calls t.test().

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const filter = args.find((a) => !a.startsWith('--'));

function listTests() {
  const files = [];
  const unit = path.join(__dirname, 'unit');
  if (fs.existsSync(unit)) {
    for (const f of fs.readdirSync(unit).sort()) {
      if (f.endsWith('.test.js')) files.push(path.join(unit, f));
    }
  }
  const stat = path.join(__dirname, 'static.test.js');
  if (fs.existsSync(stat)) files.push(stat);
  const e2e = path.join(__dirname, 'e2e_node');
  if (fs.existsSync(e2e)) {
    for (const f of fs.readdirSync(e2e).sort()) {
      if (f.endsWith('.test.js')) files.push(path.join(e2e, f));
    }
  }
  return files.filter((f) => !filter || f.includes(filter));
}

(async () => {
  let passed = 0;
  let failed = 0;
  const failures = [];
  for (const file of listTests()) {
    const rel = path.relative(__dirname, file);
    const suite = { file: rel, tests: 0 };
    const t = {
      test(name, fn) {
        suite.tests += 1;
        t._queue.push({ name, fn });
      },
      _queue: [],
    };
    let mod;
    try {
      mod = require(file);
    } catch (e) {
      failed += 1;
      failures.push(rel + ': load failed: ' + (e && e.stack ? e.stack : e));
      continue;
    }
    if (typeof mod !== 'function') {
      failed += 1;
      failures.push(rel + ': must export a function(t)');
      continue;
    }
    try {
      await mod(t);
    } catch (e) {
      failed += 1;
      failures.push(rel + ': suite setup failed: ' + (e && e.stack ? e.stack : e));
      continue;
    }
    for (const c of t._queue) {
      try {
        await c.fn();
        passed += 1;
      } catch (e) {
        failed += 1;
        failures.push(rel + ' — ' + c.name + ': ' + (e && e.message ? e.message : e));
      }
    }
    if (suite.tests === 0) {
      failed += 1;
      failures.push(rel + ': no scenarios');
    }
  }
  if (failures.length) {
    console.log(failures.join('\n'));
  }
  console.log((passed + failed ? passed + '/' + (passed + failed) : '0/0') + ' scenarios passed');
  process.exit(failed ? 1 : 0);
})();
