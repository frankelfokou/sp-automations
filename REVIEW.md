# Review — Sp-Automations vs PLAN-sp-automations.md

Date: 2026-12-19. Reviewer subagent verdict: **approved with changes** (no blockers, 3 major, several minor).

## Major findings and resolution

| # | Finding | Resolution |
| --- | --- | --- |
| M1 | `25-engine.js`: `pendingDepth` was never consumed, so repeated genuine updates on the same task accumulated depth and hit the chain limit; depth errors were attributed to the first rule instead of the matching one. | Echo consumption now clears `pendingDepth[taskId]`; `processEventInternal` consumes it one-shot; depth errors pick the first enabled rule whose trigger matches the event. Regression tests: `engine: pendingDepth is consumed…`, `engine: depth error is attributed to the matching rule…`. |
| M2 | `25-engine.js`: `runManualInternal` skipped condition evaluation, so Run now ignored failing `If`. | Manual runs now evaluate conditions: failure returns `{ok:true, outcome:'nomatch', skipped:'conditions', reason:'Conditions did not match'}`, records a `nomatch` history row (mode manual/dry), executes no actions and does not increment `runCount`; condition errors return `{ok:false, error}` with an `error` history row. Regression tests: `engine: manual run evaluates conditions…`, `engine: manual dry run with failing conditions…`. |
| M3 | `30-app.js`/`27-storage.js`: `storage.load()` replaced `schedState`, while the scheduler kept the old reference, so reloads lost scheduler timestamps. | `load()` now mutates `schedState` in place (same object identity). Regression test: `storage: load keeps the same schedState object identity…`. |

## Minor findings addressed

- `11-validate.js`: action template fields (`task.setTitle.title`, `task.setNotes.text`, `task.create.title/notes`, `ui.snack.message`, `ui.notify.title/body`, `ui.dialog.title/message`) are now validated with `SpA.templates.validate` at save/import (unknown `{{var}}`, unbalanced braces → visible error). Regression test in `unit/templates.test.js`.
- `22-triggers.js`: `matches()` logs matcher exceptions via `console.error` instead of silently returning false; `PROJECT_CHANGE_FIELDS` includes `theme` and `advancedCfg`.
- `28-messaging.js`: non-object payloads are normalized to `{data: payload}` so `storage:import` with raw data reports the right validation error.
- `ui/views/history.js`: poll failures are logged instead of swallowed by an empty catch; timestamps use `PluginAPI.formatDate` when available (cached in `UI.state.dateCache`).
- `ui/views/diagnostics.js`: last refresh reads `folders.lastSuccessAt || folders.at` (fields actually returned by `20-folders.js`).
- `ui/views/home.js`: last-run timestamps use `PluginAPI.formatDate` when available.
- `ui/router.js`: banner title comes from `UI.t('errors.bannerTitle')` instead of a hardcoded string.

## Minor findings accepted as-is

- `test/static.test.js` size budgets: plugin.js ≤350 KB, index.html ≤250 KB (implementation choice, documented in AGENTS.md); both are within the plan's intent.
- Template `{{var}}` whitelist remains checked on save (host validator) rather than in the builder preview; the builder still validates params and shows host errors on save.
- Shortcut id/label: `sp-automations:r_<id>` and label = automation name; differs slightly from the plan wording but is consistent and documented.
- Italian denylist skips hyphenated tokens so the template counter id `completati-oggi` (content required by the plan) is not flagged.
- Inline try/rethrow in `24-actions.js` and unused `timeout` in storage v1 migration: harmless leftovers, not worth churn.

## Verification

- `./test/run_tests.sh` → **438/438** scenarios passed after fixes (403 unit + 10 static + 25 e2e_node).
- Real E2E `node test/e2e_real/run-e2e.js` → **18/18** steps passed on Super Productivity 20.4.0 (app open, CDP 9222, Local REST API), marker `test/e2e_real/.e2e-passed` written.
- Legacy plugin `sp-lavoro-auto-tags` uninstall not executed: requires explicit confirmation (`node test/e2e_real/uninstall-old.js`).


## Addendum 2026-12-20 — post-approval defect: double left sidebar

- **Symptom**: opening the plugin page showed a second app sidebar inside the plugin content area (app rendered inside the plugin iframe, recursive).
- **Cause**: the plugin iframe has `srcdoc` with `allow-same-origin`; its base URL is the app's `file:///…/index.html`. The UI router used `<a href="#/…">` nav links and `win.location.hash = …` in `ctx.navigate`, so clicking a nav entry (or any navigation) loaded the app URL with that hash inside the iframe. The previous real E2E run 18/18 did not catch it because the fake DOM does not navigate on anchor click and the real E2E script's `iframeNav` wrote `location.hash` inside the iframe itself while `IFRAME_FIND` matched any document containing "Sp-Automations" (including the nested app).
- **Fix** (plan `.opencode/plan/PLAN-sp-automations-double-sidebar.md`, agreed with planner): `src/ui/router.js` now keeps internal route state (`navigate` → `applyRoute(parseHash(target))`, no-op on the same normalized target), never reads/writes `location`, no `hashchange` listener; nav entries are `<button type="button">` with `aria-current="page"`; `.spa-nav-link` has a button reset in `ui.css`.
- **New defenses**: static 11 (no `location`/`hashchange`/fragment href in dist UI), `test/e2e_node/router-nav.test.js` (4 scenarios: throwing `location` canary across all routes, zero anchors, nav button behaviour, no-op), real E2E `IFRAME_FIND` strict (`#app` present, `app-root` absent), `iframeNav` clicks nav buttons, new step 19 asserts `about:srcdoc`, title `Sp-Automations`, no `app-root`/nested plugin iframe, 4 nav buttons, one `nav.nav-sidenav`.
- **Verification**: offline suite 443/443; real E2E 19/19 on 2026-12-20; live iframe document URL `about:srcdoc`, single sidebar.
