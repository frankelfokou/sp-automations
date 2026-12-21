# Sp-Automations

Visual automations for Super Productivity (app >= 20.4.0): define **When → If → Then** rules for tasks, projects, folders (including subfolders), tags, time, work context and counters — without writing code.

## Requirements

- Super Productivity 20.4.0 or newer (desktop app).
- To build/install the plugin: `bash`, `node` (>= 18) for `build.sh`, and Python 3 for the optional installer helper.
- The plugin runs inside the app while it is open. Automations do not run when the app is closed.

## Install

1. Build the plugin package (flat ZIP):

   ```bash
   cd sp-automations
   ./build.sh
   # -> dist/plugin.js, dist/index.html, dist/sp-automations.zip
   ```

2. Start Super Productivity with remote debugging enabled (needed by the helper installer), open **Settings → Plugins**, and select the **Community** tab.

3. Install the ZIP with the helper (or upload `dist/sp-automations.zip` manually from the Community tab):

   ```bash
   python3 ~/.agents/skills/superproductivity/sp-plugin-install.py dist/sp-automations.zip
   ```

4. Enable the plugin with the toggle on the **Sp-Automations** row. A **Sp-Automations** entry appears in the app menu (automatic full view).

## First steps

1. Open **Sp-Automations** from the app menu.
2. Click **New automation** (or **Templates** to start from a ready-made rule).
3. Fill the three sections:
   - **When** — choose the trigger (e.g. *Task created in folder "Lavoro"*).
   - **If** — optional conditions; combine with **All conditions** / **Any condition** and tick **NOT** on a row to negate it.
   - **Then** — one or more actions; reorder with the arrow buttons.
4. Check the live **Preview** sentence, then **Save**.

## Concepts

| Section | Meaning | Examples |
| --- | --- | --- |
| **When** | The trigger that starts an automation | task created/completed/updated/deleted, tag added, moved to project/folder, scheduled, time tracking, daily schedule, repeating interval, active context changed, manual run, keyboard shortcut |
| **If** | Conditions checked before acting (evaluated against the task/event) | task title contains / starts with / regex, project is, task is in folder (include subfolders), has tags, estimate/spent, due date, age, weekday, time between, counter value |
| **Then** | Actions performed in order | add/remove/set tags, move to project/folder, set title/notes/due date/estimate, mark done/reopen/delete, create task or subtask, start/stop tracking, select task, folder bulk tagging/moving, rename tag, project create/open/archive, counters, snack/notify/dialog |

Folders are read from the app's own data (`menuTree`), including nested subfolders. Folder-based triggers and actions accept an **Include subfolders** option. Tag pickers show each tag's own color and Material icon.

Variables: action text fields (title, notes, messages, notifications) support `{{task.title}}`, `{{task.notes}}`, `{{task.project.title}}`, `{{task.folder.name}}`, `{{task.dueDay}}`, `{{project.title}}`, `{{today}}`, `{{time}}`, `{{rule.name}}` and similar paths.

## Templates

Seven English templates ship with the plugin: tag tasks created in folder *Lavoro*, increment a counter on completion, notify on completed tasks in *Lavoro*, move a task on a keyword, manual backfill of a folder's active tasks, Friday reminder, context switch snack. Click **Use template** to open the builder pre-filled; nothing is saved until you click **Save**.

A template that references a folder or tag name shows an error in the builder if that folder does not exist in your data.

## Reading the screen

- **Automation card**: toggle (on/off), name, the sentence `When … · If … · Then …`, last outcome badge, last run time, error count.
- **Outcome badges** (cards, history):

| Badge | Meaning |
| --- | --- |
| `ok` | at least one action ran successfully |
| `no-op` | conditions matched but every action found nothing to change |
| `no match` | conditions did not match (not recorded in history) |
| `error` | a condition or action failed; see the message on the card/history row |
| `dry run` | preview run: no data was written |
| `no snapshot` | a delete trigger had no saved state for the task, so it was skipped |

- **Banner at the top** (`Problems detected` + **Open diagnostics**): shown when saved automations are corrupted, settings are invalid, or folders could not be read. Nothing is hidden silently.
- **History** rows show outcome, automation name, timestamp, trigger, duration and mode; expand **Actions** to see each action result. **Run again** appears for partial bulk runs and errors. History keeps the last 500 runs for 7 days.

## Running automations manually

- **Run now** executes the actions immediately.
- **Dry run** previews the result without writing anything.
- If the automation's trigger or action needs a task, a target picker appears: **Focused task**, **Selected task**, a task from the list (with search), or **No task** (which shows an error for task-requiring automations).
- **Run before saving** is blocked with "Save the automation before running it."

Keyboard shortcut automations: after saving, assign the shortcut in Super Productivity settings (Plugins → Sp-Automations shortcuts); the automation acts on the focused/selected task.

## Bulk folder actions

- **Tag active tasks in folder** and **Move tasks in folder to project** process at most **200 tasks per run**. When more tasks match, the row shows `Partial: N task(s) remaining`; run it again (or use **Run again** in History) to continue. Use **Dry run** first to see how many tasks would be affected.

## Import / Export

- **Export JSON file** downloads `sp-automations-export-YYYY-MM-DD.json` containing `schemaVersion: 2`, all automations and settings.
- **Import** accepts a pasted JSON or a file (export v2 or the legacy automations v1 array). Invalid entries are skipped and reported per item; conflicting ids get fresh ids. Legacy v1 rules are migrated (`taskCreated` → `task.created`, etc.); unsupported legacy webhook actions are reported and dropped.

## Diagnostics

Shows folder reading status (number of folder nodes, last refresh, folder list), storage errors and warnings, history errors, scheduler state and next due times, plugin version. **Action log (experimental)** records action types dispatched by the app (opt-in, off by default). **Reload folders** re-reads folders after you change projects or folders in the app.

## Errors and how to fix them

| Message | Cause | Fix |
| --- | --- | --- |
| `Saved automations could not be read…` / `Automations storage is corrupted` | stored JSON invalid | open Diagnostics, re-import a good export, then save |
| `Folder not found: "…"` | template references a folder missing in your data | rename/create the folder or pick another folder in the builder |
| `This automation needs a task; choose a target task` | Run now/Dry run on a task-based automation without a target | pick **Focused task** / **Selected task** or a task from the list |
| `Target task not found: <id>` | the chosen task was deleted | choose another task |
| `Rate limit exceeded for automation (N/min)` | too many runs in 60 s | wait or raise **Max runs per minute**; three violations auto-disable the automation with a visible error |
| `Auto-disabled: rate limit exceeded` | three rate-limit violations in 60 s | re-enable the toggle after fixing the trigger/conditions |
| `Global rate limit exceeded (120/min)` | more than 120 runs per minute across all automations | narrow triggers/conditions |
| `No task in context for action …` | action requires a task but the trigger has none | use a task trigger or a manual run with a target task |
| `Project not found: …` / `Tag not found: …` | reference missing in the app | fix the picker value or enable "create missing tags" |
| `Chain depth limit exceeded (max 5)` | automations keep triggering each other | split rules or narrow conditions; the chain is stopped and recorded |
| `Storage exceeds the 256 KB limit` | too many automations | remove unused automations or export and prune |
| `Automation storage is above 192 KB` (warning) | approaching the limit | prune old automations |
| `Folders unavailable` | folder data could not be read | open Diagnostics and click **Reload folders**; check the app's project menu |
| `Command timed out` / `Host bridge is not available` | plugin host unreachable | reopen the Sp-Automations view; reload the app |

## Limits

- Up to **100 automations**, **10 conditions** and **15 actions** per automation.
- Automation storage ≤ **256 KB** (warning above 192 KB); stored in the app's synced data under keys `rules`, `settings`, `sched-state`.
- History: last **500** entries, **7 days**, stored locally only.
- Scheduler: daily time and repeating intervals run while the app is open; no catch-up after downtime.
- Not supported (by the app's plugin API): folder creation/rename, deleting tags, webhooks, editing notes through the app state directly, running while the app is closed, mobile/web.

## Verify from the command line

```bash
# unit + static + fake-app end-to-end (offline, no dependencies)
cd sp-automations && ./test/run_tests.sh

# real end-to-end against the running app (app open, remote debugging on 9222,
# Community tab open, Local REST API enabled); NOT part of the default run
node test/e2e_real/run-e2e.js

# remove the legacy sp-lavoro-auto-tags plugin (only after real E2E passed;
# asks for explicit confirmation)
node test/e2e_real/uninstall-old.js
```

## Troubleshooting

- **The plugin does not appear after install**: make sure the ZIP is flat (`manifest.json` at the root), enable the toggle on the plugin row, and reload the app. On macOS the app may not be allowed to read `~/Documents`/`~/Downloads`; copy the ZIP to `/tmp` and install from there.
- **Folders are not listed**: folders come from the app's menu tree; click **Reload folders** in Diagnostics after changes. If the app's data cannot be read, a banner appears instead of an empty list.
- **An automation does not fire**: check it is enabled (toggle), check conditions with **Dry run** on a matching task, and inspect **History** for errors or `no snapshot` (delete triggers need the task to have been seen while the app was open).
- **Template fails to load**: the folder it references is missing; create it or edit the folder picker in the builder.
- **Rate limit errors**: adjust **Max runs per minute** (1–120) or narrow the trigger.

## License

Personal project. No LICENSE file is included; treat the code as private unless a license is added.
