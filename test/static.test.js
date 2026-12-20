'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ROOT } = require('./harness');

const DIST = path.join(ROOT, 'dist');

function build() {
  execFileSync(process.execPath, [path.join(ROOT, 'tools/build.js')], { cwd: ROOT, stdio: 'pipe' });
}

function readDist(name) {
  return fs.readFileSync(path.join(DIST, name), 'utf8');
}

function zipEntries(buf) {
  // Walk local file headers; stop at central directory.
  const entries = [];
  let off = 0;
  while (off + 4 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const size = buf.readUInt32LE(off + 18);
    const name = buf.slice(off + 30, off + 30 + nameLen).toString('utf8');
    entries.push({ name, size });
    off += 30 + nameLen + extraLen + size;
  }
  return entries;
}

module.exports = async function (t) {
  build();
  const pluginJs = readDist('plugin.js');
  const indexHtml = readDist('index.html');
  const zipBuf = fs.readFileSync(path.join(DIST, 'sp-automations.zip'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  t.test('static 1: zip is flat and contains the required files', () => {
    const entries = zipEntries(zipBuf).map((e) => e.name).sort();
    assert.deepEqual(entries, ['icon.svg', 'index.html', 'manifest.json', 'plugin.js']);
    for (const n of entries) {
      assert.equal(n.includes('/'), false, 'slash in ' + n);
      assert.equal(n.includes('\\'), false, 'backslash in ' + n);
    }
    const central = zipBuf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    assert.ok(central > 0, 'central directory present');
  });

  t.test('static 2: manifest id is sp-automations and route key has no tag/', () => {
    assert.equal(manifest.id, 'sp-automations');
    assert.equal((manifest.id + '/index').includes('tag/'), false);
    assert.equal(manifest.id.includes('tag/'), false);
  });

  t.test('static 3: no external URL in dist', () => {
    for (const [name, text] of [
      ['plugin.js', pluginJs],
      ['index.html', indexHtml],
      ['manifest.json', fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')],
    ]) {
      const urls = text.match(/https?:\/\/[^\s"'`)]+/g) || [];
      // xmldoc/namespace URLs in comments are not present; any URL is suspicious
      assert.deepEqual(urls, [], name + ' contains external URLs: ' + urls.join(', '));
    }
  });

  t.test('static 4: size budgets (plugin.js 350 KB, index.html 250 KB, zip 400 KB)', () => {
    assert.ok(Buffer.byteLength(pluginJs) <= 350 * 1024, 'plugin.js ' + Buffer.byteLength(pluginJs));
    assert.ok(Buffer.byteLength(indexHtml) <= 250 * 1024, 'index.html ' + Buffer.byteLength(indexHtml));
    assert.ok(zipBuf.length <= 400 * 1024, 'zip ' + zipBuf.length);
  });

  t.test('static 5: dist contains no import(/require(', () => {
    for (const [name, text] of [['plugin.js', pluginJs], ['index.html', indexHtml]]) {
      assert.equal(/\bimport\s*\(/.test(text), false, name + ' has dynamic import');
      assert.equal(/\brequire\s*\(/.test(text), false, name + ' has require');
    }
  });

  t.test('static 6: no top-level await, no eval, and both bundles compile', () => {
    for (const [name, text] of [['plugin.js', pluginJs], ['index.html', indexHtml]]) {
      assert.equal(/\beval\s*\(/.test(text), false, name + ' contains eval');
      assert.equal(/\bnew\s+Function\s*\(/.test(text), false, name + ' contains new Function');
    }
    assert.doesNotThrow(() => new Function(pluginJs), 'plugin.js must compile in function scope (no top-level await)');
    const m = indexHtml.match(/<script>([\s\S]*)<\/script>/);
    assert.ok(m && m[1].length > 0, 'inline script found');
    assert.doesNotThrow(() => new Function(m[1]), 'index.html script must compile');
  });

  t.test('static 7: rebuild is byte-for-byte deterministic', () => {
    const before = {
      plugin: fs.readFileSync(path.join(DIST, 'plugin.js')),
      index: fs.readFileSync(path.join(DIST, 'index.html')),
      zip: fs.readFileSync(path.join(DIST, 'sp-automations.zip')),
    };
    build();
    assert.ok(before.plugin.equals(fs.readFileSync(path.join(DIST, 'plugin.js'))), 'plugin.js differs on rebuild');
    assert.ok(before.index.equals(fs.readFileSync(path.join(DIST, 'index.html'))), 'index.html differs on rebuild');
    assert.ok(before.zip.equals(fs.readFileSync(path.join(DIST, 'sp-automations.zip'))), 'zip differs on rebuild');
  });

  t.test('static 8: manifest schema (13 hooks, i18n en, sidePanel false, iFrame true)', () => {
    assert.equal(manifest.schemaVersion === undefined, true);
    assert.equal(manifest.manifestVersion, 1);
    assert.equal(manifest.version, '1.0.0');
    assert.equal(manifest.minSupVersion, '20.4.0');
    assert.equal(manifest.iFrame, true);
    assert.equal(manifest.sidePanel, false);
    assert.equal(manifest.isSkipMenuEntry, false);
    assert.deepEqual(manifest.i18n, { languages: ['en'] });
    assert.equal(manifest.hooks.length, 13);
    ['taskCreated', 'taskComplete', 'taskUpdate', 'taskDelete', 'currentTaskChange', 'finishDay', 'persistedDataChanged', 'action', 'anyTaskUpdate', 'projectListUpdate', 'workContextChange', 'dataChanged', 'dayChange'].forEach((h) => {
      assert.ok(manifest.hooks.includes(h), 'missing hook ' + h);
    });
    assert.equal(typeof manifest.description, 'string');
    assert.ok(manifest.description.length > 20);
  });

  t.test('static 9: no Italian residue in dist (word-boundary denylist)', () => {
    const denylist = ['Quando', 'Allora', 'regola', 'regole', 'automazione', 'automazioni', 'cartella', 'cartelle', 'progetto', 'progetti', 'esegui', 'salva', 'salvare', 'elimina', 'storico', 'impostazioni', 'chiudi', 'aggiungi', 'rimuovi', 'cerca', 'nessun', 'nessuna', 'errore', 'errori', 'esito', 'giorno', 'settimana', 'oggi', 'domani'];
    for (const [name, text] of [['plugin.js', pluginJs], ['index.html', indexHtml]]) {
      for (const word of denylist) {
        const re = new RegExp('(^|[^A-Za-z-])' + word + '([^A-Za-z-]|$)', 'i');
        assert.equal(re.test(text), false, name + ' contains Italian word: ' + word);
      }
    }
  });

  t.test('static 10: window.parent whitelist (only parent.postMessage with PLUGIN_MESSAGE)', () => {
    for (const [name, text] of [['plugin.js', pluginJs], ['index.html', indexHtml]]) {
      assert.equal(/\bwindow\.ea\b/.test(text), false, name + ' accesses window.ea');
      assert.equal(/\bparent\.ea\b/.test(text), false, name + ' accesses parent.ea');
      assert.equal(/\bwindow\.top\b/.test(text), false, name + ' accesses window.top');
      const re = /\.parent\.([A-Za-z_$][\w$]*)/g;
      let m;
      while ((m = re.exec(text))) {
        assert.equal(m[1], 'postMessage', name + ' accesses parent.' + m[1]);
      }
      const postRe = /parent\.postMessage\(/g;
      let p;
      let count = 0;
      while ((p = postRe.exec(text))) {
        count += 1;
        const windowText = text.slice(p.index, p.index + 160);
        assert.ok(windowText.includes('PLUGIN_MESSAGE'), name + ' has a postMessage without PLUGIN_MESSAGE: ' + windowText.slice(0, 80));
      }
      if (name === 'index.html') assert.ok(count >= 1, name + ' expected the PLUGIN_MESSAGE post');
    }
  });

  t.test('static 11: plugin UI never navigates its iframe (no location, no hashchange, no fragment href)', () => {
    const script = indexHtml.match(/<script>([\s\S]*)<\/script>/);
    assert.ok(script, 'inline script found');
    const js = script[1];
    assert.equal(/\blocation\b/.test(js), false, 'index.html script references location');
    assert.equal(/\bhashchange\b/.test(js), false, 'index.html script listens to hashchange');
    assert.equal(/href\s*=\s*["']#/.test(indexHtml), false, 'index.html contains a fragment href');
    assert.equal(/href\s*:\s*["']#/.test(js), false, 'index.html script creates fragment href attributes');
    // sanity: the router still exists and uses internal navigation
    assert.ok(/\bnavigate\s*:/.test(js), 'router navigate handler present');
  });
};
