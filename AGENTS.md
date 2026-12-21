# AGENTS — Sp-Automations

<!-- spec:2026-12-19 -->

Super Productivity plugin `sp-automations` v1.0.0 (app >= 20.4.0). Engineering documentation: architecture, data contract, invariants, decisions, risks, verification. The contract source is `.opencode/plan/PLAN-sp-automations.md` (workspace level).

## Tree

```
sp-automations/
├── manifest.json                  plugin manifest (id sp-automations, 13 hooks, iFrame, sidePanel:false)
├── icon.svg                       manifest icon
├── build.sh                       wrapper → node tools/build.js
├── tools/build.js                 deterministic host concat + inline UI + flat ZIP (zero deps)
├── src/host/                      concatenated into dist/plugin.js (one scope, `var SpA = {}`)
│   ├── 00-namespace.js            util (clone, ids, dates, bytes, lookupRegistry)
│   ├── 10-schema.js               schema v2 model, limits, defaults
│   ├── 11-validate.js             validator (rules/doc/settings/params)
│   ├── 12-templates.js            {{var.path}} template engine with whitelist
│   ├── 20-folders.js              menuTree reader from IndexedDB SUP_OPS + recursive index
│   ├── 21-snapshot.js             taskId → last seen state; diff for tag±/reopen/scheduled
│   ├── 22-triggers.js             24 triggers + hook normalizer (routing)
│   ├── 23-conditions.js           21 conditions + evaluator (all/any, negate, regex guard)
│   ├── 24-actions.js              31 actions + executor (no-op, bulk cap 200, irreversible)
│   ├── 25-engine.js               pipeline, echo suppression, rate limit, depth, history, dry run
│   ├── 26-scheduler.js            lazy timer chain, daily+weekday, interval, sched-state
│   ├── 27-storage.js              keyed persistDataSynced batched (≥1200 ms), v1/v2 import, history
│   ├── 28-messaging.js            command router + payload validation
│   ├── 29-templates-lib.js        7 built-in templates (EN)
│   └── 30-app.js                  wiring: onReady, hooks, shortcuts, commands, teardown (menu entry is host-automatic; no header button)
├── src/ui/                        inlined into dist/index.html
│   ├── index.template.html        shell with /*__CSS__*/ and /*__JS__*/ placeholders
│   ├── ui.css                     styles on app CSS vars, light/dark, responsive
│   ├── strings.js                 single English string table (flat dictionary + UI.t)
│   ├── presenter.js               pure: catalog mirror, When/If/Then sentences, draft validation
│   ├── api-client.js              PLUGIN_MESSAGE client + PluginAPI whitelist + DOM helper (textContent only)
│   ├── router.js                  internal router (5 routes, no URL/location), view lifecycle, dataChanged debounce, banner
│   ├── main.js                    bootstraps client + router on DOM ready
│   └── views/                     _shared.js, home.js, builder.js, templates.js, history.js, diagnostics.js
├── test/
│   ├── run_tests.sh / run.js      single command; unit + static + e2e_node (exit ≠ 0 on failure)
│   ├── harness.js                 FakePluginAPI, fake IndexedDB, fake storage, loadHost, loadUi
│   ├── unit/*.test.js             11 unit areas (403 scenarios)
│   ├── static.test.js             10 checks on the built dist
│   ├── e2e_node/_helpers.js       fake DOM + bridge
│   ├── e2e_node/lifecycle.test.js 25 lifecycle scenarios (headless views + built bundle sandbox)
│   ├── e2e_node/router-nav.test.js 4 routing regression scenarios (no location, buttons, no-op)
│   ├── e2e_node/ui-quality.test.js 8 UI quality scenarios (theme tokens, skeleton, CSS icons, optimistic toggle, tag symbols/colors, title refs, safe colors, selects)
│   └── e2e_real/
│       ├── run-e2e.js             19 real steps + cleanup (requires running app, CDP 9222, sp-api)
│       └── uninstall-old.js       removes legacy sp-lavoro-auto-tags, explicit confirmation only
└── dist/                          generated (gitignored): plugin.js, index.html, sp-automations.zip
```

## Architecture

```mermaid
flowchart LR
  subgraph Host[plugin.js — host]
    H[hooks 30-app] --> N[normalizeHook 22]
    N --> E[engine 25]
    E --> TR[triggers 22]
    E --> CO[conditions 23]
    E --> AC[actions 24]
    ST[storage 27] <--> E
    FO[folders 20: IndexedDB SUP_OPS] --> TR
    SCH[scheduler 26] --> E
    MS[router 28-messaging] --> E
  end
  subgraph UI[index.html — iframe, EN]
    V[views home/builder/templates/history/diagnostics] --> P[presenter 14]
    V --> CL[api-client]
  end
  CL -->|PLUGIN_MESSAGE| MS
  CL -->|PluginAPI.*| APP[Super Productivity]
  E -->|PluginAPI: updateTask/addTag/counter...| APP
```

Hook → rule → action sequence (including self-echo suppression):

```mermaid
sequenceDiagram
  participant App as Super Productivity
  participant H as 30-app hook
  participant E as engine 25
  participant S as snapshot 21
  participant A as actions 24
  App->>H: taskUpdate {task, changes}
  H->>E: ingestHook
  E->>E: consumeEcho? (own update → drop)
  E->>S: load + diff → derived events (tagAdded, reopened, scheduled)
  E->>E: triggers.matches + conditions.evaluate
  E->>A: execute actions (wrapped API notes echo)
  A->>App: updateTask / addTag / counter...
  E->>E: history + meta + onChange (debounced save 1200 ms)
```

Scheduler lifecycle:

```mermaid
flowchart LR
  R[rules change / start] --> C[compute next due per rule]
  C --> T[setTimeout earliest]
  T --> F[fireDue: emit event + stamp lastRuns]
  F --> C
  U[onUnload] --> X[clear timer + unregister shortcuts]
```

## Data contract

Rule schema v2 (stored in `rules` key as `{schemaVersion: 2, rules: [...]}`):

| Field | Type | Invariant / notes |
| --- | --- | --- |
| `id` | string `r_[a-z0-9]{6,20}` | unique in document; import collision → new id |
| `name` | string, 1..80 | required, trimmed |
| `isEnabled` | boolean | disabled rules ignored by engine and scheduler |
| `trigger` | `{type, params}` | type in registry (24); params validated against descriptor defaults/required/bounds |
| `conditions` | `{combinator: 'all'\|'any', items: [{type, params, negate}]}` | ≤10 items; empty items = match (true) |
| `actions` | `[{type, params}]` | 1..15 items; irreversible actions flagged (`task.delete`) require explicit confirmation on save |
| `options` | `{onError: 'continue'\|'halt', maxPerMinute: 1..120}` | default `continue`, 20 |
| `meta` | `{createdAt, updatedAt, runCount, lastRunAt, lastOutcome, errorCount}` | `lastOutcome` in `ok,error,noop,nomatch,dry,no-snapshot` |

Storage and local data:

| Store | Key | Shape | Notes |
| --- | --- | --- | --- |
| synced (`persistDataSynced`) | `rules` | `{schemaVersion: 2, rules}` | ≤256 KB hard limit, warning >192 KB; batched ≥1200 ms |
| synced | `settings` | `{language: 'en', catchUp: false, actionLog: false}` | `actionLog` opt-in registers `action` hook at runtime |
| synced | `sched-state` | `{lastRuns: {...}, lastLogicalDay?}` | daily stamps `date HH:MM`, interval timestamps |
| localStorage | `sp-automations:history` | array of entries | ≤500 entries, 7 days, local only; corrupt → reset with visible error |

Engine invariants (single place: `25-engine.js`):

- Commands are serialized through one promise queue; a failing command never blocks the next.
- Self-echo: writes made by actions (`task.update/create/delete`) are remembered for 3 s (echoes) with the changed fields; matching hook events are dropped. A real change on a different field is not suppressed.
- Chain depth: pending depth propagates to events caused by own writes; depth > 5 is skipped with a visible `error` history row.
- Rate limits: per-rule `maxPerMinute` (60 s window); global 120/min; 3 per-rule violations within 60 s auto-disable the rule (`onAutoDisable` + snack + log).
- Manual run: `needsTask` = trigger `taskRequired` OR any action `taskRequired`; requires `targetTask`, else explicit error. Dry run performs no writes, increments no `runCount`, sets `lastOutcome: 'dry'`.
- Bulk actions cap at 200 tasks per run; return `partial: true, remaining: n`; history carries `partial/remaining`.
- Delete triggers with no snapshot: `outcome: 'no-snapshot'` history row, no actions.

Folder index (read-only, `20-folders.js`): IndexedDB database `SUP_OPS`, object store `state_cache`, record `current` → `state.menuTree.projectTree` (nodes `k:'f'` folder with `children`, `k:'p'` project). Corrupt/unavailable data returns `{ok:false, error}` surfaced in Diagnostics and banner; never silently empty.

Message protocol (iframe → host, `PLUGIN_MESSAGE` with `messageId`; replies `PLUGIN_MESSAGE_RESPONSE`/`PLUGIN_MESSAGE_ERROR`):

| Command | Payload | Result |
| --- | --- | --- |
| `automations:get` | `{}` | `{ok, automations, settings, errors, warnings, corrupt}` |
| `automations:save` | `{automation, confirmIrreversible?}` | `{ok, automation}` or `{ok:false, errors}` or `{ok:false, code:'IRREVERSIBLE_ACTIONS', irreversible}` |
| `automations:delete` / `duplicate` | `{id}` | `{ok, ...}` |
| `automations:toggle` | `{id, isEnabled}` | `{ok, id, isEnabled}` |
| `automations:run` | `{id, mode?: 'run'\|'dry', targetTaskId?}` | `{ok, outcome, actions, historyId, partial, remaining}` |
| `history:get` / `history:clear` / `history:rerun` | `{automationId?, limit?, entryId?}` | entries / `{ok}` / run result |
| `diag:get` / `diag:actionlog` | `{}` / `{enabled}` | diagnostics snapshot |
| `folders:get` | `{}` | refreshes then returns `{ok, folders, status}` |
| `templates:list` / `templates:instantiate` | `{}` / `{templateId}` | 7 template descriptors / prefilled rule (not saved) |
| `storage:export` / `storage:import` | `{}` / `{data}` | payload / `{ok, imported, skipped, settingsApplied}` |
| `download:export` | `{filename, data}` | `{ok, filename}` (host-side `downloadFile`) |
| `shortcuts:register` / `shortcuts:unregister` | `{automationId}` / `{id}` | shortcut id |

Iframe API rules: only `window.PluginAPI` methods and `window.parent.postMessage({type:'PLUGIN_MESSAGE', ...})`. No other `window.parent.*` access, no `window.ea`, no `window.top` (enforced by static check 10). The iframe UI never navigates its own document: no `location` access, no `hashchange`, no fragment `<a href="#…">` (enforced by static check 11, `test/e2e_node/router-nav.test.js` and real E2E step 19); navigation is an internal route state held by `router.js`. `templates:list`/`templates:instantiate` are additions over the plan's Appendix H list to let the iframe show host templates without duplicating folder logic.

## Module responsibilities

| File | Responsibility (single) |
| --- | --- |
| `src/host/25-engine.js` | rule matching pipeline, guards, history, manual run; the only orchestrator of host execution |
| `src/host/30-app.js` | plugin wiring and command handlers; the only layer touching PluginAPI lifecycle (no header button; menu entry auto) |
| `src/host/27-storage.js` | persistence batching, validation on load, import/export, history store |
| `src/host/24-actions.js` | action registry + per-action execute/preview/describe |
| `src/host/22-triggers.js`, `23-conditions.js` | registries, matchers, `describe` (EN phrases) |
| `src/ui/presenter.js` | pure catalog mirror + sentence builder + draft validation (no DOM) |
| `src/ui/router.js` | internal routing (no URL/location), lifecycle cleanup scoping, dataChanged debounce, error banner |
| `src/ui/views/*.js` | one view per file; DOM only via `UI.dom.el`/`textContent` |

## Decisions

| Decision | Motivation | Alternative discarded |
| No header button: the plugin is opened from the automatic app menu entry only | one click target, no duplicate icon in the header toolbar (header is for frequent actions and counters) | header button (`registerHeaderButton` with `auto_awesome`) removed on 2026-12-20 |
| Native look via host theme tokens + CSS-only Material Symbols + skeleton + optimistic toggle | the host injects its UI kit and theme tokens into the iframe; copying them gives native look and removes layout jumps; optimistic toggle avoids a full re-render | hand-rolled palette/fonts and full reload after every control (slower, visually foreign) |
| Tag picker shows each tag's own Material icon tinted by its color; native selects rounded with calmer optgroup styling | tag identity lives in `getAllTags()` (`color`, `icon`); a tag-only color is sanitized to `#hex` before becoming a CSS variable; title references from templates resolve to the real tag id (no duplicate row) | plain checkbox rows with full color dots and generic text, OS-styled selects |
| --- | --- | --- |
| Host-side engine + iframe GUI via `PLUGIN_MESSAGE` | hooks/timers/downloads/shortcuts only in host; iframe only renders and sends commands | running engine in iframe (no access to host hooks, downloadFile, shortcuts) |
| UI catalog mirrored in `presenter.js` as pure data | iframe cannot import host modules; tests compare it entry by entry against host registries | shipping host registries to the iframe (bundles validation/actions, duplication anyway) |
| Describe phrases duplicated in presenter, verified against host `describe` | card sentences are pure UI strings; consistency enforced by presenter tests for every registry entry | computing sentences host-side (round-trip per card, not pure) |
| Flat conditions (`all/any` + `negate`) | maps 1:1 to UI sections and stays under the 10-condition cap | nested groups (more UI, deferred to F3) |
| `persistDataSynced` batched ≥1200 ms | host rate limit ~1/s; batches multiple edits | saving on every keystroke (rate-limit errors, corrupted UX) |
| Folders read from IndexedDB `SUP_OPS` | app exposes no folder API; read-only index derived from `menuTree` | asking users to duplicate project lists (drift) |
| Bulk actions capped at 200 with partial/remaining + Run again | bounded work inside a hook, resumable | unbounded loop over all tasks (blocks host, no visibility) |
| v1 import migrates known trigger/condition/action names; webhook dropped with report | preserves old plugin rules without carrying unsupported webhook | silent drop (ban-list) |
| `index.html` inline CSS+JS, flat ZIP, deterministic build | host serves only `index.html`; static checks require flat archive and reproducibility | external assets/CSS files (not served in iframe) |
| Deliberate no-op detection in actions | avoids echo loops and misleading `ok` outcomes | treating no-change as `ok` (misleading history) |
| Real E2E in separate scripts, never in `run_tests.sh` | requires a live app with debugging port and Community tab; must not run automatically | running it in CI/default suite (not hermetic) |
| Legacy plugin uninstall gated by marker + explicit confirmation | prevent removing the working old plugin until the new one passed real E2E | automatic removal after tests (destructive) |

## Risks and traps

- **Catalog drift**: `presenter.js` mirrors host registry ids/params/groups; `unit/presenter.test.js` fails if any field or phrase differs from host `describe`. Update both when adding a trigger/condition/action (and re-generate the catalog section in presenter.js).
- **`UI.dom.el` flattens nested arrays** for children: views rely on it for filter chips arrays; a plain `forEach` previously dropped them.
- **Router cleanups are scoped**: per-view cleanups are cleared on each render; global cleanups (dataChanged debounce) live separately and are cleared on `stop()`.
- **srcdoc iframe + fragment link/hash write navigates the iframe to the app URL** → the app renders inside the plugin page (double sidebar, recursive iframe). Never touch `location` in `src/ui`; nav entries are `<button type="button">` calling the internal router (no-op on the same target). Enforced by static 11, `router-nav.test.js` canary on `location`, and real E2E step 19 (`about:srcdoc`, `#app` present, no `app-root`, single `nav.nav-sidenav`).
- **Fake DOM `select.options` includes optgroup options**; real browsers do, a naive fake did not — keep the getter in `test/e2e_node/_helpers.js` when extending views.
- **Home import report survives reload** because it is stored in view state (`state.importReport`); rendering it only inside the handler loses it after the list reloads.
- **Run result messages do not auto-refresh the view** (refresh re-renders and would wipe the status line); the list updates on the next reload/dataChanged.
- **Snapshot not populated at startup for existing tasks?** `30-app.js` calls `refreshSnapshot()` on init, so delete triggers work for tasks present at plugin start; tasks created while the plugin is disabled have no snapshot → `no-snapshot`.
- **Rate-limit tests use a fixed clock**; `runTimes` keyed by rule id, 60 s window, 3 violations auto-disable. Global limit test hits 60 runs × 2 rules = 120 then blocks.
- **gitleaks runs on commit**: no secrets in plugin/test strings; `sp-api` token is never printed by scripts.
- **macOS: install the ZIP from `/tmp`, not from `~/Documents`** — macOS TCC blocks the app from reading `~/Documents` (and `~/Downloads`), so `sp-plugin-install.py <zip in Documents>` sets the file input but no install dialog appears; `cp dist/sp-automations.zip /tmp/sp-automations.zip` then install from `/tmp` (verified on Mac 2026-12-20).
- **Tag references by title**: templates store tag titles (e.g. `lavoro`), not ids; the picker resolves them to the real tag so color/icon show once. Never add a second row for the same tag.
- **CDP can expose a docked DevTools page target**: select the target whose URL is `file:`/title is Super Productivity, not the first `type:'page'` (fixed in `test/e2e_real/*.js`).
- **Real E2E preconditions**: app open with `--remote-debugging-port=9222`, single page target, Community tab of Settings → Plugins open, Local REST API enabled on this machine, `sp-api` working; app closed or no REST → script exits 2 before touching anything.
- **Real E2E cleanup**: test tasks are deleted; test counter `sp-automations-e2e` is reported (cannot be deleted through REST; remove in app if unwanted); user rules are not restored automatically beyond the script's own import steps.
- **Old plugin stays installed** until `node test/e2e_real/uninstall-old.js` is run with `--yes` or confirmation and the `.e2e-passed` marker exists.
- **Real E2E DOM automation traps** (learned while running it): the Community tab must be active before `sp-plugin-install.py` (script opens Settings → Plugins → Community first); plugin enable toggle is `li[data-plugin-id="sp-automations"] button[role="switch"]` (aria-checked), not the summary button; the Import/Export panel toggles, so check for a textarea before clicking; plugin iframe `body.innerText` includes the inline script source — read `#app`; REST returns `tagIds` (ids, not titles) and `simple-counters` values as a `countOnDay` map; browser download filename gets a ` (1)` suffix on repeats; target picker options load asynchronously after clicking Run now/Dry run (poll for the task option); dry-run zero-write comparison must not start tracking on the task.

## Tests and commands

```bash
cd sp-automations
./build.sh                      # dist/plugin.js, dist/index.html, dist/sp-automations.zip
./test/run_tests.sh             # 451 scenarios: 403 unit + 11 static + 37 e2e_node
./test/run_tests.sh unit/engine # filter by file substring
node test/e2e_real/run-e2e.js   # real app E2E (not part of the default suite)
node test/e2e_real/uninstall-old.js --dry-run   # inspect legacy plugin presence
```

Test map:

| Area | File | Scenarios |
| --- | --- | --- |
| schema + validator | `test/unit/schema.test.js` | 30+ |
| template engine | `test/unit/templates.test.js` | 10+ |
| folders menuTree | `test/unit/folders.test.js` | 12+ |
| snapshot/diff | `test/unit/snapshot.test.js` | 8+ |
| triggers + routing | `test/unit/triggers.test.js` | 55+ |
| conditions + evaluator | `test/unit/conditions.test.js` | 45+ |
| actions + executor | `test/unit/actions.test.js` | 40+ |
| engine | `test/unit/engine.test.js` | 30+ |
| scheduler | `test/unit/scheduler.test.js` | 12+ |
| storage/history/import | `test/unit/storage.test.js` | 14+ |
| messaging + app wiring | `test/unit/messaging.test.js` | 24 |
| presenter/presenter catalog | `test/unit/presenter.test.js` | 24 |
| static checks 1–10 | `test/static.test.js` | 10 |
| UI lifecycle (home/builder/templates/history/diagnostics/router/bundle) | `test/e2e_node/lifecycle.test.js` | 25 |
| real E2E (18 steps + cleanup) | `test/e2e_real/run-e2e.js` | 18 |
| routing regression (no location, buttons, no-op) | `test/e2e_node/router-nav.test.js` | 4 |
| UI quality (theme tokens, skeleton, CSS icons, optimistic toggle, tag symbols/colors, title refs, selects) | `test/e2e_node/ui-quality.test.js` | 8 |
| legacy uninstall (separate, confirmed) | `test/e2e_real/uninstall-old.js` | 1 |

Static checks: flat ZIP; manifest id and no `tag/`; no external URLs; size budgets (plugin.js ≤350 KB, index.html ≤250 KB, zip ≤400 KB — current ~192/137/331 KB); no `import(`/`require(`; no `eval`/`new Function` and bundles compile; deterministic rebuild; manifest schema (13 hooks, i18n en, sidePanel false); no Italian residue in dist; `window.parent` whitelist; UI never navigates (no `location`/`hashchange`/fragment href).

## Status and open items

- Offline suite green: 451/451 scenarios (2026-12-22: 403 unit + 11 static + 37 e2e_node), after the tag-symbol/title-reference fix. (2026-12-21: 450/450 after the first tag-picker pass.) (2026-12-21: 447/447 after the native/fluid UI pass.) (2026-12-20: 443/443 after the double-sidebar fix.) Reviewer report in `REVIEW.md` (verdict: approved with changes; all 3 major findings fixed with regression tests).
- Real E2E executed on 2026-12-19 (18/18) and re-run on 2026-12-20 after the internal-routing fix against Super Productivity 20.4.0 (app open, CDP 9222, Local REST API): **19/19 steps passed** including iframe isolation (`about:srcdoc`, no nested app, single sidebar); marker `test/e2e_real/.e2e-passed` (gitignored). The script cleans up test tasks, rules, history and export files; the test counter `sp-automations-e2e` is created by the counter step and reset to 0 at cleanup (delete it in the app if unwanted).
- Legacy uninstall (`uninstall-old.js`) is **not executed**: it needs the marker plus explicit confirmation (`--yes` or interactive). `sp-lavoro-autotag` is still installed.
- Backlog F2: experimental flag-gated triggers (`action`-derived, `folder.changed`, `project.created/deleted`, `tag.created/updated`, `tasks.scan`), shortcut default assignment in-app, older `f2` items. F3: webhook (contract in plan Appendix M), nested condition groups, side-panel quick view.
