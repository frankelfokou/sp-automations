(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});
  UI.views = UI.views || {};

  function el(doc, tag, attrs, children) {
    return UI.dom.el(doc, tag, attrs, children);
  }

  var WEEKDAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  UI.views.builder = {
    root: null,
    ctx: null,
    alive: false,
    draft: null,
    original: null,
    automations: [],
    errors: [],
    confirmIrreversible: false,
    runAnchor: null,

    async enter(rootEl, ctx, params) {
      this.root = rootEl;
      this.ctx = ctx;
      this.alive = true;
      this.errors = [];
      this.confirmIrreversible = false;
      var self = this;
      ctx.addCleanup(function () { self.alive = false; });
      UI.dom.clear(rootEl);
      rootEl.appendChild(UI.shared.skeleton(ctx.doc, 2));

      var list = await ctx.client.sendCommand('automations:get', {});
      this.automations = (list && list.automations) || [];
      await UI.shared.loadLookups(ctx);

      var id = params.id;
      if (params.query && params.query.template) {
        var res = await ctx.client.sendCommand('templates:instantiate', { templateId: params.query.template });
        if (!res || !res.ok) {
          ctx.showError((res && res.error) || 'Template failed');
          this.draft = UI.presenter.newDraft();
        } else {
          this.draft = UI.presenter.cloneDraft(res.automation);
        }
        this.original = null;
      } else if (id && id !== 'new') {
        var found = this.automations.find(function (r) { return r.id === id; });
        if (!found) {
          ctx.showError('Automation not found: ' + id);
          this.draft = UI.presenter.newDraft();
          this.original = null;
        } else {
          this.draft = UI.presenter.cloneDraft(found);
          this.original = UI.presenter.cloneDraft(found);
        }
      } else {
        this.draft = UI.presenter.newDraft();
        this.original = null;
      }
      this.render();
    },

    leave() {
      this.alive = false;
    },

    refresh() {},

    isSaved() {
      return this.automations.some(function (r) { return r.id === this.draft.id; }.bind(this));
    },

    render() {
      var doc = this.ctx.doc;
      var rootEl = this.root;
      var self = this;
      var t = UI.t;
      var P = UI.presenter;
      var lookups = UI.shared.lookupFns(UI.state.lookups);
      UI.dom.clear(rootEl);

      var title = el(doc, 'h2', { text: this.original ? t('builder.titleEdit') : t('builder.titleNew') });
      rootEl.appendChild(el(doc, 'div', { className: 'spa-toolbar' }, [title]));

      var nameInput = el(doc, 'input', {
        type: 'text', className: 'spa-input', value: this.draft.name,
        placeholder: t('builder.namePlaceholder'), 'aria-label': t('builder.nameLabel'), maxlength: '80',
      });
      nameInput.addEventListener('change', function () {
        self.draft.name = nameInput.value;
        self.updatePreview();
      });
      rootEl.appendChild(UI.shared.fieldLabel(doc, t('builder.nameLabel'), nameInput));

      var preview = el(doc, 'p', { className: 'spa-preview', id: 'spa-preview', 'aria-live': 'polite', text: P.sentence(this.draft, lookups).text });
      rootEl.appendChild(el(doc, 'section', { className: 'spa-card' }, [
        el(doc, 'h3', { text: t('builder.preview') }), preview,
      ]));
      this.previewEl = preview;

      // ---- When ----
      var whenSection = el(doc, 'section', { className: 'spa-card', 'aria-label': t('builder.when') }, [el(doc, 'h3', { text: t('builder.when') })]);
      var trigEntry = P.entry('triggers', this.draft.trigger.type) || P.list('triggers')[0];
      var trigSelect = this.entrySelect(doc, 'triggers', this.draft.trigger.type, function (nextId) {
        self.draft.trigger = P.newTrigger(nextId);
        self.render();
      }, t('builder.triggerLabel'));
      whenSection.appendChild(UI.shared.fieldLabel(doc, t('builder.triggerLabel'), trigSelect));
      whenSection.appendChild(this.paramsForm(doc, 'triggers', trigEntry, this.draft.trigger.params, function () {
        self.updatePreview();
      }));
      rootEl.appendChild(whenSection);

      // ---- If ----
      var ifSection = el(doc, 'section', { className: 'spa-card', 'aria-label': t('builder.if') }, [el(doc, 'h3', { text: t('builder.if') })]);
      var combo = UI.shared.select(doc, [
        { value: 'all', label: t('builder.combinatorAll') },
        { value: 'any', label: t('builder.combinatorAny') },
      ], this.draft.conditions.combinator, function (v) {
        self.draft.conditions.combinator = v;
        self.render();
      }, { 'aria-label': t('builder.combinatorAll') + ' / ' + t('builder.combinatorAny') });
      ifSection.appendChild(UI.shared.fieldLabel(doc, t('builder.if'), combo));
      this.draft.conditions.items.forEach(function (item, index) {
        var entry = P.entry('conditions', item.type) || P.list('conditions')[0];
        var row = el(doc, 'div', { className: 'spa-row', 'data-index': index });
        row.appendChild(this.entrySelect(doc, 'conditions', item.type, function (nextId) {
          self.draft.conditions.items[index] = P.newCondition(nextId);
          self.render();
        }, t('builder.conditionLabel')));
        row.appendChild(UI.shared.checkbox(doc, !!item.negate, function (v) {
          self.draft.conditions.items[index].negate = v;
          self.render();
        }, t('builder.negate')));
        row.appendChild(this.paramsForm(doc, 'conditions', entry, item.params, function () {
          self.updatePreview();
        }));
        row.appendChild(UI.shared.button(doc, t('builder.removeCondition'), function () {
          self.draft.conditions.items.splice(index, 1);
          self.render();
        }, { className: 'spa-btn spa-btn-ghost', 'aria-label': t('builder.removeCondition') }));
        ifSection.appendChild(row);
      }, this);
      var addCondRow = el(doc, 'div', { className: 'spa-add-row' });
      var condPick = this.entrySelect(doc, 'conditions', '', function () {}, '');
      var condDefault = P.list('conditions')[0].id;
      condPick.value = condDefault;
      addCondRow.appendChild(condPick);
      addCondRow.appendChild(UI.shared.button(doc, t('builder.addCondition'), function () {
        if (self.draft.conditions.items.length >= P.LIMITS.maxConditions) {
          self.errors = [{ path: 'conditions', message: 'too many conditions (max ' + P.LIMITS.maxConditions + ')' }];
          self.render();
          return;
        }
        self.draft.conditions.items.push(P.newCondition(condPick.value));
        self.errors = [];
        self.render();
      }));
      ifSection.appendChild(addCondRow);
      rootEl.appendChild(ifSection);

      // ---- Then ----
      var thenSection = el(doc, 'section', { className: 'spa-card', 'aria-label': t('builder.then') }, [el(doc, 'h3', { text: t('builder.then') })]);
      this.draft.actions.forEach(function (action, index) {
        var entry = P.entry('actions', action.type) || P.list('actions')[0];
        var row = el(doc, 'div', { className: 'spa-row', 'data-index': index });
        row.appendChild(this.entrySelect(doc, 'actions', action.type, function (nextId) {
          self.draft.actions[index] = P.newAction(nextId);
          self.render();
        }, t('builder.actionLabel')));
        row.appendChild(this.paramsForm(doc, 'actions', entry, action.params, function () {
          self.updatePreview();
        }));
        row.appendChild(UI.shared.button(doc, '↑', function () {
          if (index === 0) return;
          var tmp = self.draft.actions[index - 1];
          self.draft.actions[index - 1] = self.draft.actions[index];
          self.draft.actions[index] = tmp;
          self.render();
        }, { className: 'spa-btn spa-btn-ghost', 'aria-label': t('builder.moveUp'), disabled: index === 0 }));
        row.appendChild(UI.shared.button(doc, '↓', function () {
          if (index === self.draft.actions.length - 1) return;
          var tmp = self.draft.actions[index + 1];
          self.draft.actions[index + 1] = self.draft.actions[index];
          self.draft.actions[index] = tmp;
          self.render();
        }, { className: 'spa-btn spa-btn-ghost', 'aria-label': t('builder.moveDown'), disabled: index === self.draft.actions.length - 1 }));
        row.appendChild(UI.shared.button(doc, t('builder.removeAction'), function () {
          self.draft.actions.splice(index, 1);
          self.render();
        }, { className: 'spa-btn spa-btn-ghost', 'aria-label': t('builder.removeAction') }));
        thenSection.appendChild(row);
      }, this);
      var addActRow = el(doc, 'div', { className: 'spa-add-row' });
      var actPick = this.entrySelect(doc, 'actions', '', function () {}, '');
      actPick.value = P.list('actions')[0].id;
      addActRow.appendChild(actPick);
      addActRow.appendChild(UI.shared.button(doc, t('builder.addAction'), function () {
        if (self.draft.actions.length >= P.LIMITS.maxActions) {
          self.errors = [{ path: 'actions', message: 'too many actions (max ' + P.LIMITS.maxActions + ')' }];
          self.render();
          return;
        }
        self.draft.actions.push(P.newAction(actPick.value));
        self.errors = [];
        self.render();
      }));
      thenSection.appendChild(addActRow);
      rootEl.appendChild(thenSection);

      // ---- Options ----
      var opts = this.draft.options || (this.draft.options = { onError: 'continue', maxPerMinute: 20 });
      var onErrorSelect = UI.shared.select(doc, [
        { value: 'continue', label: t('builder.onErrorContinue') },
        { value: 'halt', label: t('builder.onErrorHalt') },
      ], opts.onError || 'continue', function (v) {
        self.draft.options.onError = v;
      }, { 'aria-label': t('builder.onErrorLabel') });
      var rateInput = el(doc, 'input', {
        type: 'number', className: 'spa-input', min: '1', max: '120', value: String(opts.maxPerMinute || 20),
        'aria-label': t('builder.maxPerMinuteLabel'),
      });
      rateInput.addEventListener('change', function () {
        self.draft.options.maxPerMinute = Number(rateInput.value);
      });
      rootEl.appendChild(el(doc, 'section', { className: 'spa-card' }, [
        el(doc, 'h3', { text: t('builder.optionsTitle') }),
        UI.shared.fieldLabel(doc, t('builder.onErrorLabel'), onErrorSelect),
        UI.shared.fieldLabel(doc, t('builder.maxPerMinuteLabel'), rateInput),
      ]));

      // ---- Errors ----
      var errBox = el(doc, 'div', { className: 'spa-errors', role: 'alert', id: 'spa-builder-errors' });
      this.errors.forEach(function (e) {
        errBox.appendChild(UI.shared.inlineMessage(doc, e.path + ': ' + e.message, 'error'));
      });
      rootEl.appendChild(errBox);
      this.errBox = errBox;

      // ---- Irreversible ----
      var check = UI.presenter.validateDraft(this.draft);
      if (check.irreversible.length) {
        var names = check.irreversible.map(function (i) { return self.draft.actions[i].type; }).join(', ');
        var box = el(doc, 'div', { className: 'spa-panel', role: 'alert' }, [
          UI.shared.inlineMessage(doc, t('builder.irreversibleWarning', { actions: names }), 'error'),
          UI.shared.checkbox(doc, self.confirmIrreversible, function (v) { self.confirmIrreversible = v; }, t('builder.irreversibleConfirm')),
        ]);
        rootEl.appendChild(box);
      }

      // ---- Footer ----
      var footer = el(doc, 'div', { className: 'spa-actions spa-footer' });
      footer.appendChild(UI.shared.button(doc, t('common.save'), function () { self.save(); }, { className: 'spa-btn spa-btn-primary' }));
      footer.appendChild(UI.shared.button(doc, t('common.cancel'), function () {
        if (UI.presenter.isDirty(self.draft, self.original) && self.ctx.confirmLeave) {
          if (!self.ctx.confirmLeave(t('common.unsaved'))) return;
        }
        self.ctx.navigate('home');
      }, { className: 'spa-btn spa-btn-ghost' }));
      if (this.isSaved()) {
        footer.appendChild(UI.shared.button(doc, t('home.runNow'), function () {
          self.run('run');
        }));
        footer.appendChild(UI.shared.button(doc, t('home.dryRun'), function () {
          self.run('dry');
        }));
      }
      rootEl.appendChild(footer);
      this.runAnchor = el(doc, 'div', { className: 'spa-run-anchor' });
      rootEl.appendChild(this.runAnchor);
    },

    entrySelect(doc, kind, value, onChange, ariaLabel) {
      var P = UI.presenter;
      var sel = el(doc, 'select', { className: 'spa-input', 'aria-label': ariaLabel || kind });
      if (kind === 'conditions') {
        sel.appendChild(el(doc, 'option', { value: '', text: '— ' + UI.t('builder.conditionLabel') + ' —' }));
      }
      P.groups(kind).forEach(function (g) {
        var og = el(doc, 'optgroup', { label: g.group });
        g.items.forEach(function (e) {
          var o = el(doc, 'option', { value: e.id, text: e.name });
          if (e.id === value) o.selected = true;
          og.appendChild(o);
        });
        sel.appendChild(og);
      });
      if (value) sel.value = value;
      sel.addEventListener('change', function () {
        if (sel.value) onChange(sel.value);
      });
      return sel;
    },

    paramsForm(doc, kind, entry, params, onChange) {
      var self = this;
      var P = UI.presenter;
      var wrap = el(doc, 'div', { className: 'spa-params' });
      if (!entry || !entry.params) return wrap;
      Object.keys(entry.params).forEach(function (key) {
        if (!P.isParamVisible(kind, entry.id, key, params)) return;
        var desc = entry.params[key];
        wrap.appendChild(self.paramControl(doc, kind, entry, key, desc, params, onChange));
      });
      return wrap;
    },

    paramControl(doc, kind, entry, key, desc, params, onChange) {
      var self = this;
      var P = UI.presenter;
      var label = P.paramLabel(key);
      var lookups = UI.shared.lookupFns(UI.state.lookups);
      var value = params ? params[key] : undefined;
      var control;

      function update(next, rerender) {
        if (!params || typeof params !== 'object') params = {};
        if (next === undefined) delete params[key];
        else params[key] = next;
        if (rerender) self.render();
        else if (onChange) onChange();
      }

      if (key === 'tagIds' && desc.type === 'string[]') {
        var tagBox = el(doc, 'div', { className: 'spa-checks spa-tag-picker' });
        var known = (lookups.tags || []).map(function (tg) { return { id: tg.id, title: tg.title || tg.id, color: tg.color, icon: tg.icon }; });
        var selectedRefs = Array.isArray(value) ? value.slice() : [];
        // A rule can reference a tag by title (templates do); resolve it to the
        // real tag so the picker shows one entry with the tag's own color/icon.
        function resolveTag(ref) {
          var lower = String(ref).toLowerCase();
          for (var i = 0; i < known.length; i++) {
            if (known[i].id === ref || String(known[i].title).toLowerCase() === lower) return known[i].id;
          }
          return ref;
        }
        var selectedIds = selectedRefs.map(resolveTag);
        selectedIds.forEach(function (id) {
          if (!known.some(function (k) { return k.id === id; })) known.push({ id: id, title: id });
        });
        known.forEach(function (tg) {
          tagBox.appendChild(UI.shared.tagCheckbox(doc, tg, selectedIds.indexOf(tg.id) !== -1, function (checked) {
            if (checked) { if (selectedIds.indexOf(tg.id) === -1) selectedIds.push(tg.id); }
            else selectedIds = selectedIds.filter(function (x) { return x !== tg.id; });
            update(selectedIds.slice(), false);
          }));
        });
        control = tagBox;
      } else if (key === 'projectId' && desc.type === 'string') {
        var pOpts = [{ value: '', label: '—' }].concat((lookups.projects || []).map(function (p) {
          return { value: p.id, label: p.title || p.id };
        }));
        if (value && !pOpts.some(function (o) { return o.value === value; })) pOpts.push({ value: value, label: value });
        control = UI.shared.select(doc, pOpts, value || '', function (v) { update(v || undefined, false); if (onChange) onChange(); });
      } else if (key === 'projectIds' && desc.type === 'string[]') {
        var pBox = el(doc, 'div', { className: 'spa-checks' });
        var pSel = Array.isArray(value) ? value.slice() : [];
        var projList = (lookups.projects || []).map(function (p) { return { id: p.id, title: p.title || p.id }; });
        pSel.forEach(function (id) {
          if (!projList.some(function (k) { return k.id === id; })) projList.push({ id: id, title: id });
        });
        projList.forEach(function (p) {
          pBox.appendChild(UI.shared.checkbox(doc, pSel.indexOf(p.id) !== -1, function (checked) {
            var cur = Array.isArray(params[key]) ? params[key].slice() : [];
            if (checked) { if (cur.indexOf(p.id) === -1) cur.push(p.id); }
            else cur = cur.filter(function (x) { return x !== p.id; });
            update(cur, false);
          }, p.title));
        });
        control = pBox;
      } else if (key === 'folderId' && desc.type === 'string') {
        var fOpts = [{ value: '', label: '—' }].concat(UI.shared.folderOptions(lookups.folders).map(function (f) {
          return { value: f.id, label: f.label };
        }));
        if (value && !fOpts.some(function (o) { return o.value === value; })) fOpts.push({ value: value, label: value });
        control = UI.shared.select(doc, fOpts, value || '', function (v) { update(v || undefined, false); if (onChange) onChange(); });
      } else if (desc.type === 'boolean') {
        control = UI.shared.checkbox(doc, !!value, function (v) { update(v, false); if (onChange) onChange(); });
      } else if (desc.type === 'enum') {
        control = UI.shared.select(doc, desc.values.map(function (v) { return { value: v, label: v }; }), value === undefined ? desc.default : value, function (v) {
          update(v, false);
        });
      } else if (desc.type === 'number') {
        control = el(doc, 'input', {
          type: 'number', className: 'spa-input',
          value: value === undefined ? '' : String(value),
          min: desc.min !== undefined ? String(desc.min) : null,
          max: desc.max !== undefined ? String(desc.max) : null,
        });
        control.addEventListener('change', function () {
          var n = control.value === '' ? undefined : Number(control.value);
          update(n, false);
        });
      } else if (desc.type === 'number[]') {
        var nBox = el(doc, 'div', { className: 'spa-checks' });
        var vals = Array.isArray(value) ? value.slice() : [];
        var minV = desc.itemMin !== undefined ? desc.itemMin : 1;
        var maxV = desc.itemMax !== undefined ? desc.itemMax : 7;
        for (var n = minV; n <= maxV; n++) {
          (function (num) {
            var lbl = maxV === 7 && minV === 1 && key === 'weekdays' ? WEEKDAY_LABELS[num - 1] : String(num);
            nBox.appendChild(UI.shared.checkbox(doc, vals.indexOf(num) !== -1, function (checked) {
              var cur = Array.isArray(params[key]) ? params[key].slice() : [];
              if (checked) { if (cur.indexOf(num) === -1) cur.push(num); }
              else cur = cur.filter(function (x) { return x !== num; });
              cur.sort(function (a, b) { return a - b; });
              update(cur, false);
            }, lbl));
          })(n);
        }
        control = nBox;
      } else if (desc.type === 'string[]' && desc.itemValues) {
        var selBox = el(doc, 'div', { className: 'spa-checks' });
        var chosen = Array.isArray(value) ? value.slice() : [];
        desc.itemValues.forEach(function (iv) {
          selBox.appendChild(UI.shared.checkbox(doc, chosen.indexOf(iv) !== -1, function (checked) {
            var cur = Array.isArray(params[key]) ? params[key].slice() : [];
            if (checked) { if (cur.indexOf(iv) === -1) cur.push(iv); }
            else cur = cur.filter(function (x) { return x !== iv; });
            update(cur, false);
          }, iv));
        });
        control = selBox;
      } else if (desc.type === 'string[]') {
        control = el(doc, 'input', { type: 'text', className: 'spa-input', value: Array.isArray(value) ? value.join(', ') : '' });
        control.addEventListener('change', function () {
          var parts = control.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
          update(parts, false);
        });
      } else {
        var multiline = key === 'message' || key === 'body' || key === 'notes' || key === 'text' || key === 'title';
        control = multiline
          ? el(doc, 'textarea', { className: 'spa-input spa-textarea', 'aria-label': label, value: value === undefined ? '' : String(value) })
          : el(doc, 'input', {
              type: 'text', className: 'spa-input', 'aria-label': label,
              value: value === undefined ? '' : String(value),
              placeholder: desc.patternError ? desc.patternError : '',
            });
        control.addEventListener('change', function () {
          update(control.value, false);
        });
      }

      if (desc.required) control.setAttribute('aria-required', 'true');
      return UI.shared.fieldLabel(doc, label, control);
    },

    updatePreview() {
      if (!this.previewEl) return;
      var lookups = UI.shared.lookupFns(UI.state.lookups);
      this.previewEl.textContent = UI.presenter.sentence(this.draft, lookups).text;
    },

    async save() {
      var P = UI.presenter;
      var v = P.validateDraft(this.draft);
      this.errors = v.errors;
      if (!v.ok) {
        this.render();
        return;
      }
      var irreversible = v.irreversible.length > 0;
      if (irreversible && !this.confirmIrreversible) {
        this.errors = [{ path: 'actions', message: UI.t('errors.irreversible') }];
        this.render();
        return;
      }
      try {
        var res = await this.ctx.client.sendCommand('automations:save', {
          automation: this.draft,
          confirmIrreversible: irreversible ? true : undefined,
        });
        if (!res || !res.ok) {
          this.errors = ((res && res.errors) || [(res && res.error) || 'Save failed']).map(function (m) {
            return { path: 'save', message: m };
          });
          this.render();
          return;
        }
        this.draft = UI.presenter.cloneDraft(res.automation);
        this.original = UI.presenter.cloneDraft(res.automation);
        this.errors = [];
        this.ctx.navigate('home');
      } catch (e) {
        this.errors = [{ path: 'save', message: UI.t('errors.saveFailed', { message: UI.shared.errorText(e) }) }];
        this.render();
      }
    },

    run(mode) {
      if (!this.runAnchor) return;
      UI.dom.clear(this.runAnchor);
      if (UI.presenter.isDirty(this.draft, this.original)) {
        this.runAnchor.appendChild(UI.shared.inlineMessage(this.ctx.doc, UI.t('builder.saveFirst'), 'error'));
        return;
      }
      UI.shared.runAutomation(this.ctx, this.draft, mode, this.runAnchor);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
