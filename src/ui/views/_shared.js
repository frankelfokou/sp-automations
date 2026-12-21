(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});
  UI.views = UI.views || {};

  var shared = {};

  // Shown immediately on first mount so the layout does not jump when host
  // commands resolve. Host commands are fast; this keeps the perceived load smooth.
  shared.skeleton = function (doc, count) {
    var box = UI.dom.el(doc, 'div', { className: 'spa-skeleton', role: 'status', 'aria-label': UI.t('common.loading') });
    for (var i = 0; i < (count || 3); i++) {
      box.appendChild(UI.dom.el(doc, 'div', { className: 'spa-skeleton-card' }));
    }
    box.appendChild(UI.dom.el(doc, 'div', { className: 'spa-skeleton-line is-short' }));
    return box;
  };

  shared.errorText = function (e) {
    return e && e.message ? e.message : String(e);
  };

  shared.loadLookups = async function (ctx) {
    var out = { projects: [], tags: [], folders: [], folderStatus: null };
    try {
      out.projects = (await ctx.client.callApi('getAllProjects')) || [];
    } catch (e) {
      ctx.showError('Projects could not be read: ' + shared.errorText(e));
    }
    try {
      out.tags = (await ctx.client.callApi('getAllTags')) || [];
    } catch (e) {
      ctx.showError('Tags could not be read: ' + shared.errorText(e));
    }
    try {
      var f = await ctx.client.sendCommand('folders:get', {});
      if (f && f.ok) {
        out.folders = f.folders || [];
        out.folderStatus = f.status || null;
      }
    } catch (e) {
      ctx.showError('Folders could not be read: ' + shared.errorText(e));
    }
    UI.state.lookups = out;
    return out;
  };

  shared.lookupFns = function (lookups) {
    var l = lookups || UI.state.lookups || { projects: [], tags: [], folders: [] };
    var pMap = {};
    (l.projects || []).forEach(function (p) { if (p && p.id) pMap[p.id] = p.title || p.id; });
    var tMap = {};
    (l.tags || []).forEach(function (t) { if (t && t.id) tMap[t.id] = t.title || t.id; });
    var fMap = {};
    (l.folders || []).forEach(function (f) { if (f && f.id) fMap[f.id] = f.path || f.name || f.id; });
    return {
      projectTitle: function (id) { return pMap[id] || null; },
      tagTitle: function (id) { return tMap[id] || null; },
      folderName: function (id) { return fMap[id] || null; },
      projects: l.projects || [],
      tags: l.tags || [],
      folders: l.folders || [],
      folderStatus: l.folderStatus || null,
    };
  };

  shared.folderOptions = function (folders) {
    return (folders || []).map(function (f) {
      return { id: f.id, label: (f.path || f.name || f.id) + ' (' + f.id + ')' };
    });
  };

  shared.fmtDate = function (ctx, ms) {
    if (!ms) return UI.t('home.never');
    try {
      if (ctx.client.api && typeof ctx.client.api.formatDate === 'function') {
        var f = ctx.client.api.formatDate(new Date(ms), 'medium');
        if (f && typeof f.then === 'function') return f;
        if (f) return String(f);
      }
    } catch (e) {
      // fall through to ISO
    }
    try {
      return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
    } catch (e) {
      return String(ms);
    }
  };

  shared.outcomeLabel = function (outcome) {
    var map = UI.strings.outcomes;
    return map && Object.prototype.hasOwnProperty.call(map, outcome) ? map[outcome] : String(outcome || '');
  };

  shared.el = function (doc, tag, attrs, children) {
    return UI.dom.el(doc, tag, attrs, children);
  };

  // Material Symbols ligatures are drawn by CSS (:before), so button.textContent
  // stays exactly the label used by tests and screen readers.
  var BUTTON_ICONS = {
    'New automation': 'spa-icon-new',
    'Import / Export': 'spa-icon-import',
    Templates: 'spa-icon-templates',
    Edit: 'spa-icon-edit',
    Duplicate: 'spa-icon-duplicate',
    'Run now': 'spa-icon-run',
    'Dry run': 'spa-icon-dry',
    Export: 'spa-icon-export',
    Delete: 'spa-icon-delete',
    Save: 'spa-icon-save',
    Cancel: 'spa-icon-cancel',
    'Clear history': 'spa-icon-clear',
    'Run again': 'spa-icon-again',
    'Reload folders': 'spa-icon-reload',
  };

  shared.button = function (doc, label, onClick, extra) {
    var cfg = Object.assign({ type: 'button', className: 'spa-btn', text: label, onClick: onClick }, extra || {});
    var icon = BUTTON_ICONS[label];
    if (icon && (cfg.className || '').indexOf(icon) === -1) cfg.className = String(cfg.className || '') + ' spa-icon ' + icon;
    return shared.el(doc, 'button', cfg);
  };

  shared.fieldLabel = function (doc, text, control) {
    return shared.el(doc, 'label', { className: 'spa-field' }, [shared.el(doc, 'span', { text: text }), control]);
  };

  shared.select = function (doc, options, value, onChange, extra) {
    var sel = shared.el(doc, 'select', Object.assign({ className: 'spa-input' }, extra || {}));
    options.forEach(function (o) {
      var opt = shared.el(doc, 'option', { value: o.value, text: o.label });
      if (o.value === value) opt.selected = true;
      sel.appendChild(opt);
    });
    if (value !== undefined && value !== null) sel.value = value;
    if (onChange) sel.addEventListener('change', function () { onChange(sel.value); });
    return sel;
  };

  // Tag pickers carry the tag's own identity: color dot (when the tag has a
  // color) and its Material Symbols icon. Values stay textContent for tests/a11y.
  shared.tagCheckbox = function (doc, tag, checked, onChange) {
    var safeColor = typeof tag.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(tag.color) ? tag.color : null;
    var style = '--tag-color:' + (safeColor || 'var(--text-color-muted)');
    var box = UI.shared.checkbox(doc, !!checked, onChange);
    box.className = 'spa-check';
    // Every tag gets its own symbol: the app's icon when present, the generic
    // label icon otherwise. The tag color tints the symbol instead of a plain dot.
    var parts = [box, shared.el(doc, 'span', { className: 'spa-tag-icon material-icons', text: tag.icon || 'label', style: style })];
    parts.push(shared.el(doc, 'span', { className: 'spa-tag-name', text: tag.title || tag.id }));
    return shared.el(doc, 'label', { className: 'spa-tag-option', style: style, title: tag.title || tag.id }, parts);
  };

  shared.checkbox = function (doc, checked, onChange, label, extra) {
    var box = shared.el(doc, 'input', Object.assign({ type: 'checkbox', className: 'spa-check' }, extra || {}));
    box.checked = !!checked;
    if (onChange) box.addEventListener('change', function () { onChange(box.checked); });
    if (!label) return box;
    return shared.el(doc, 'label', { className: 'spa-inline' }, [box, shared.el(doc, 'span', { text: label })]);
  };

  shared.inlineMessage = function (doc, text, kind) {
    return shared.el(doc, 'p', { className: 'spa-message spa-message-' + (kind || 'info'), role: kind === 'error' ? 'alert' : 'status', text: text });
  };

  // Small inline confirm: replaces the anchor content with Confirm/Cancel buttons.
  shared.confirmInline = function (doc, anchor, message, onConfirm) {
    var box = shared.el(doc, 'div', { className: 'spa-confirm', role: 'alertdialog' }, [
      shared.el(doc, 'span', { text: message }),
      shared.button(doc, UI.t('common.confirm'), function () { onConfirm(); }),
      shared.button(doc, UI.t('common.cancel'), function () { anchor.removeChild(box); }, { className: 'spa-btn spa-btn-ghost' }),
    ]);
    anchor.appendChild(box);
    return box;
  };

  shared.needsTask = function (rule) {
    var P = UI.presenter;
    var trig = rule && rule.trigger ? P.entry('triggers', rule.trigger.type) : null;
    if (trig && trig.taskRequired) return true;
    return ((rule && rule.actions) || []).some(function (a) {
      var e = P.entry('actions', a.type);
      return !!(e && e.taskRequired);
    });
  };

  shared.runResultText = function (res) {
    if (!res) return UI.t('errors.commandFailed', { message: 'empty response' });
    if (res.ok === false) return res.error || res.errors && res.errors.join('; ') || UI.t('errors.commandFailed', { message: 'unknown' });
    var parts = [];
    if (res.outcome) parts.push(UI.t('builder.runResult', { outcome: shared.outcomeLabel(res.outcome) }));
    if (res.partial) parts.push(UI.t('history.partial', { remaining: res.remaining || 0 }));
    return parts.join(' · ');
  };

  // Target picker + automations:run for both Home and Builder.
  shared.runAutomation = function (ctx, rule, mode, anchor) {
    var doc = ctx.doc;
    var box = shared.el(doc, 'div', { className: 'spa-runbox', role: 'group', 'aria-label': UI.t('builder.targetLabel') });
    var msg = shared.el(doc, 'div', { className: 'spa-runmsg', role: 'status' });
    function showMsg(text, isError) {
      UI.dom.clear(msg);
      msg.appendChild(shared.inlineMessage(doc, text, isError ? 'error' : 'ok'));
    }
    if (!shared.needsTask(rule)) {
      box.appendChild(msg);
      anchor.appendChild(box);
      ctx.client.sendCommand('automations:run', { id: rule.id, mode: mode }).then(function (res) {
        showMsg(shared.runResultText(res), !res || res.ok === false);
      }).catch(function (e) {
        showMsg(UI.t('errors.commandFailed', { message: shared.errorText(e) }), true);
      });
      return box;
    }
    var targetValue = '__none__';
    var select = shared.el(doc, 'select', { className: 'spa-input', 'aria-label': UI.t('builder.targetLabel') });
    function fillTasks(tasks, filter) {
      UI.dom.clear(select);
      select.appendChild(shared.el(doc, 'option', { value: '__none__', text: UI.t('builder.targetNone') }));
      select.appendChild(shared.el(doc, 'option', { value: '__focused__', text: UI.t('builder.targetFocused') }));
      select.appendChild(shared.el(doc, 'option', { value: '__selected__', text: UI.t('builder.targetSelected') }));
      var low = String(filter || '').toLowerCase();
      (tasks || []).forEach(function (t) {
        if (low && String(t.title || '').toLowerCase().indexOf(low) === -1) return;
        select.appendChild(shared.el(doc, 'option', { value: t.id, text: t.title || t.id }));
      });
      var opts = Array.from(select.options || []);
      if (opts.some(function (o) { return o.value === targetValue; })) select.value = targetValue;
      else if (opts.length) {
        select.value = opts[0].value;
        targetValue = opts[0].value;
      }
    }
    var search = shared.el(doc, 'input', { type: 'search', className: 'spa-input', placeholder: UI.t('builder.targetSearchPlaceholder'), 'aria-label': UI.t('builder.targetSearch') });
    var tasks = [];
    ctx.client.callApi('getTasks').then(function (list) {
      tasks = list || [];
      fillTasks(tasks, '');
    }).catch(function (e) {
      showMsg('Tasks could not be read: ' + shared.errorText(e), true);
    });
    search.addEventListener('input', function () { fillTasks(tasks, search.value); });
    select.addEventListener('change', function () { targetValue = select.value; });
    var runBtn = shared.button(doc, mode === 'dry' ? UI.t('home.dryRun') : UI.t('home.runNow'), function () {
      var chosen = select.value;
      targetValue = chosen;
      var p;
      if (chosen === '__focused__') p = ctx.client.callApi('getFocusedTask');
      else if (chosen === '__selected__') p = ctx.client.callApi('getSelectedTask');
      else if (chosen === '__none__') p = Promise.resolve(null);
      else p = Promise.resolve(tasks.find(function (t) { return t.id === chosen; }) || null);
      p.then(function (task) {
        if (!task || !task.id) {
          showMsg(UI.t('errors.noTarget'), true);
          return;
        }
        return ctx.client.sendCommand('automations:run', { id: rule.id, mode: mode, targetTaskId: task.id }).then(function (res) {
          showMsg(shared.runResultText(res), !res || res.ok === false);
        });
      }).catch(function (e) {
        showMsg(UI.t('errors.commandFailed', { message: shared.errorText(e) }), true);
      });
    });
    box.appendChild(shared.fieldLabel(doc, UI.t('builder.targetLabel'), select));
    box.appendChild(shared.fieldLabel(doc, UI.t('builder.targetSearch'), search));
    box.appendChild(shared.el(doc, 'div', { className: 'spa-actions' }, [runBtn]));
    box.appendChild(msg);
    anchor.appendChild(box);
    return box;
  };

  UI.shared = shared;
})(typeof window !== 'undefined' ? window : globalThis);
