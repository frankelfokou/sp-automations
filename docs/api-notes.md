# API notes — verified against Super Productivity 20.4.0

Source reviewed: `super-productivity` v20.4.0 (`src/app/plugins/util/plugin-iframe.util.ts`, `plugin-runner.ts`, `plugin-api.ts`, `packages/plugin-api/src/types.ts`).

| Topic | Verified fact | Impact |
| --- | --- | --- |
| Host execution | `plugin.js` runs via `new Function('plugin','PluginAPI','setTimeout','setInterval','clearTimeout','clearInterval', code)` in strict mode; no modules, no top-level await | host bundle is one IIFE scope with `var SpA = {}` |
| Iframe delivery | host builds `srcdoc` from `index.html` with injected `PluginAPI` script at start of `<head>`; only the flat `index.html` is served | CSS/JS inline in `index.html` |
| Menu entry | host adds the menu entry itself when `iFrame && !sidePanel && !isSkipMenuEntry` | plugin registers only the header button, no `registerMenuEntry` |
| Iframe API methods | `PluginAPI.*` proxies over `PLUGIN_API_CALL`; allowed set includes `getTasks`, `getSelectedTask`, `getFocusedTask`, `getAllProjects`, `getAllTags`, `registerHook`, `formatDate`, `showSnack`, etc. `registerShortcut`, `downloadFile`, `persistDataSynced` are host-only | shortcuts and export downloads run through host commands |
| Iframe messages | iframe → host: `{type:'PLUGIN_MESSAGE', messageId, message:{type,payload}}`; host replies `PLUGIN_MESSAGE_RESPONSE {messageId,result}` or `PLUGIN_MESSAGE_ERROR {messageId,error}` | `src/ui/api-client.js` implements request/response with timeout |
| Hooks to iframe | iframe `registerHook` uses placeholder `IFRAME_HANDLER`; host pushes `PLUGIN_HOOK_EVENT` for declared hooks | views register `dataChanged` for refresh; declarations in manifest include 13 hooks |
| Shortcuts | `registerShortcut({id,label,onExec})` is host-only; user binds the key in Settings → Keyboard → **Plugin Shortcuts** (`plugin_<pluginId>:<id>`) | shortcut rules registered on save, unregistered on delete; default binding is none |
| Folders | no PluginAPI/hook exposes folders; app state in IndexedDB `SUP_OPS`, store `state_cache`, record `current`, `state.menuTree.projectTree` (folder nodes `k:'f'` with `children`, project nodes `k:'p'`) | read-only folder index with visible errors |
| Persistence | `persistDataSynced(data, key)` keyed; rate limit ~1/s | storage batches dirty keys ≥1200 ms; keys `rules`, `settings`, `sched-state` |
| Task delete hook | `taskDelete` payload carries `{taskId}` (no task) | snapshot store supplies last known state; missing → `no-snapshot` |
| Tracking hook | `currentTaskChange` delivers `{current, previous}` for every transition | normalized into `task.tracking.stopped` (previous) + `task.tracking.started` (current) |
| Action hook | `action` hook exists and is declared; handler registered at runtime only when Action log is enabled | opt-in diagnostics, no cost by default |
| Cache | plugin code lives in IndexedDB `SUPPluginCache`, store `plugins`, keyed by plugin id; manifest JSON string under `manifest` | installer/uninstaller verify presence/removal there |
| Route safety | plugin id containing `tag/` crashes the route; `sp-automations` is safe | static check asserts `id + '/index'` has no `tag/` |
| `downloadFile` | host-only method (`PluginAPI.downloadFile(filename, data)`) | export goes through `download:export` command |
