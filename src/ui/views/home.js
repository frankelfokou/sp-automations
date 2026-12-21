(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});
  UI.views = UI.views || {};

  function el(doc, tag, attrs, children) {
    return UI.dom.el(doc, tag, attrs, children);
  }

  UI.views.home = {
    state: { search: '', filter: 'all', showIO: false, importReport: null, automations: [], settings: {}, errors: [], warnings: [], corrupt: false },
    root: null,
    ctx: null,
    alive: false,

    async enter(rootEl, ctx) {
      this.root = rootEl;
      this.ctx = ctx;
      this.alive = true;
      var self = this;
      ctx.addCleanup(function () { self.alive = false; });
      UI.dom.clear(rootEl);
      rootEl.appendChild(UI.shared.skeleton(ctx.doc, 3));
      await this.load();
      this.render();
    },
    leave() {
      this.alive = false;
    },
    async refresh() {
      if (!this.alive) return;
      await this.load();
      if (this.alive) this.render();
    },
    async load() {
      var ctx = this.ctx;
      var res = await ctx.client.sendCommand('automations:get', {});
      this.state.automations = (res && res.automations) || [];
      this.state.settings = (res && res.settings) || {};
      this.state.errors = (res && res.errors) || [];
      this.state.warnings = (res && res.warnings) || [];
      this.state.corrupt = !!(res && res.corrupt);
      await UI.shared.loadLookups(ctx);
      UI.state.dateCache = UI.state.dateCache || {};
      for (var i = 0; i < this.state.automations.length; i++) {
        var lr = this.state.automations[i].meta && this.state.automations[i].meta.lastRunAt;
        if (lr && !UI.state.dateCache[lr]) {
          try {
            UI.state.dateCache[lr] = await UI.shared.fmtDate(ctx, lr);
          } catch (e) {
            UI.state.dateCache[lr] = new Date(lr).toISOString();
          }
        }
      }
      if (this.state.corrupt) ctx.showError(UI.t('errors.corrupted'));
      else if (this.state.errors.length) ctx.showError(this.state.errors[0]);
      else ctx.clearError();
    },

    visible() {
      var s = this.state;
      var low = s.search.trim().toLowerCase();
      return s.automations.filter(function (r) {
        if (s.filter === 'active' && !r.isEnabled) return false;
        if (s.filter === 'paused' && r.isEnabled) return false;
        if (s.filter === 'errors' && !(r.meta && r.meta.lastOutcome === 'error')) return false;
        if (!low) return true;
        return String(r.name || '').toLowerCase().indexOf(low) !== -1;
      });
    },

    async reload() {
      await this.load();
      if (this.alive) this.render();
    },

    render() {
      var doc = this.ctx.doc;
      var rootEl = this.root;
      var self = this;
      UI.dom.clear(rootEl);

      var t = UI.t;
      var header = el(doc, 'div', { className: 'spa-toolbar' }, [
        el(doc, 'h2', { text: t('home.title') }),
        el(doc, 'div', { className: 'spa-actions' }, [
          UI.shared.button(doc, t('home.newAutomation'), function () { self.ctx.navigate('builder/new'); }),
          UI.shared.button(doc, t('common.import') + ' / ' + t('common.export'), function () {
            self.state.showIO = !self.state.showIO;
            self.render();
          }),
          UI.shared.button(doc, t('templates.title'), function () { self.ctx.navigate('templates'); }, { className: 'spa-btn spa-btn-ghost' }),
        ]),
      ]);
      rootEl.appendChild(header);

      if (this.state.showIO) rootEl.appendChild(this.renderIO());

      var search = el(doc, 'input', {
        type: 'search', className: 'spa-input', value: this.state.search,
        placeholder: t('common.searchPlaceholder'), 'aria-label': t('common.search'),
      });
      search.addEventListener('input', function () {
        self.state.search = search.value;
        self.renderList();
      });
      var filters = el(doc, 'div', { className: 'spa-filters', role: 'group' }, [
        search,
        ['all', 'active', 'paused', 'errors'].map(function (f) {
          var label = t('home.filter' + f.charAt(0).toUpperCase() + f.slice(1));
          return UI.shared.button(doc, label, function () {
            self.state.filter = f;
            self.render();
          }, { className: 'spa-btn spa-chip' + (self.state.filter === f ? ' is-active' : ''), 'data-filter': f });
        }),
      ]);
      rootEl.appendChild(filters);

      var list = el(doc, 'div', { className: 'spa-list', id: 'spa-home-list' });
      rootEl.appendChild(list);
      this.listEl = list;
      this.renderList();
    },

    renderList() {
      var doc = this.ctx.doc;
      var list = this.listEl;
      if (!list) return;
      UI.dom.clear(list);
      var t = UI.t;
      var lookups = UI.shared.lookupFns(UI.state.lookups);
      var items = this.visible();
      if (!items.length) {
        var empty = el(doc, 'div', { className: 'spa-empty' }, [
          el(doc, 'h3', { text: t('home.emptyTitle') }),
          el(doc, 'p', { text: t('home.emptyBody') }),
          UI.shared.button(doc, t('home.emptyTemplates'), function () { this.ctx.navigate('templates'); }.bind(this)),
        ]);
        list.appendChild(empty);
        return;
      }
      var self = this;
      items.forEach(function (rule) {
        list.appendChild(self.renderCard(rule, lookups));
      });
    },

    renderCard(rule, lookups) {
      var doc = this.ctx.doc;
      var self = this;
      var t = UI.t;
      var sentence = UI.presenter.sentence(rule, lookups);
      var meta = rule.meta || {};
      var card = el(doc, 'article', { className: 'spa-card' + (rule.isEnabled ? '' : ' is-paused'), 'data-id': rule.id });

      var toggle = el(doc, 'input', {
        type: 'checkbox', className: 'spa-toggle', checked: !!rule.isEnabled,
        'aria-label': t('home.toggle') + ': ' + rule.name,
      });
      toggle.addEventListener('change', function () {
        var previous = rule.isEnabled;
        rule.isEnabled = toggle.checked;
        UI.dom.toggleClass(card, 'is-paused', !rule.isEnabled);
        self.ctx.client.sendCommand('automations:toggle', { id: rule.id, isEnabled: rule.isEnabled }).catch(function (e) {
          rule.isEnabled = previous;
          toggle.checked = previous;
          UI.dom.toggleClass(card, 'is-paused', !previous);
          self.ctx.showError(t('errors.commandFailed', { message: UI.shared.errorText(e) }));
        });
      });

      var outcome = UI.shared.outcomeLabel(meta.lastOutcome || 'nomatch');
      var status = el(doc, 'div', { className: 'spa-card-status' }, [
        el(doc, 'span', { className: 'spa-badge spa-badge-' + (meta.lastOutcome || 'nomatch'), text: outcome }),
        el(doc, 'span', { text: t('home.lastRun') + ': ' + (meta.lastRunAt ? (UI.state.dateCache && UI.state.dateCache[meta.lastRunAt]) || new Date(meta.lastRunAt).toISOString() : t('home.never')) }),
        meta.errorCount ? el(doc, 'span', { className: 'spa-danger', text: t('home.lastError') + ' (' + meta.errorCount + ')' }) : null,
      ]);

      var menu = el(doc, 'div', { className: 'spa-card-menu' }, [
        UI.shared.button(doc, t('common.edit'), function () { self.ctx.navigate('builder/' + rule.id); }),
        UI.shared.button(doc, t('common.duplicate'), function () {
          self.ctx.client.sendCommand('automations:duplicate', { id: rule.id }).then(function () { return self.reload(); })
            .catch(function (e) { self.ctx.showError(UI.shared.errorText(e)); });
        }),
        UI.shared.button(doc, t('home.runNow'), function () {
          var anchor = el(doc, 'div', { className: 'spa-run-anchor' });
          card.appendChild(anchor);
          UI.shared.runAutomation(self.ctx, rule, 'run', anchor);
        }),
        UI.shared.button(doc, t('home.dryRun'), function () {
          var anchor = el(doc, 'div', { className: 'spa-run-anchor' });
          card.appendChild(anchor);
          UI.shared.runAutomation(self.ctx, rule, 'dry', anchor);
        }),
        UI.shared.button(doc, t('common.export'), function () {
          self.exportSingle(rule);
        }),
        UI.shared.button(doc, t('common.delete'), function () {
          UI.shared.confirmInline(doc, card, t('home.deleteConfirm', { name: rule.name }), function () {
            self.ctx.client.sendCommand('automations:delete', { id: rule.id }).then(function () { return self.reload(); })
              .catch(function (e) { self.ctx.showError(UI.shared.errorText(e)); });
          });
        }, { className: 'spa-btn spa-btn-danger' }),
      ]);

      card.appendChild(el(doc, 'div', { className: 'spa-card-head' }, [
        toggle,
        el(doc, 'h3', { text: rule.name, className: 'spa-card-title' }),
      ]));
      card.appendChild(el(doc, 'p', { className: 'spa-sentence', text: sentence.text }));
      card.appendChild(status);
      card.appendChild(menu);
      return card;
    },

    async exportSingle(rule) {
      try {
        var payload = {
          schemaVersion: 2,
          exportedAt: new Date().toISOString(),
          rules: [rule],
          settings: this.state.settings,
        };
        var date = new Date().toISOString().slice(0, 10);
        await this.ctx.client.sendCommand('download:export', {
          filename: 'sp-automations-' + (rule.name || 'automation').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30) + '-' + date + '.json',
          data: JSON.stringify(payload, null, 2),
        });
      } catch (e) {
        this.ctx.showError(UI.t('errors.commandFailed', { message: UI.shared.errorText(e) }));
      }
    },

    renderIO() {
      var doc = this.ctx.doc;
      var self = this;
      var t = UI.t;
      var box = el(doc, 'section', { className: 'spa-panel', 'aria-label': t('importExport.title') });
      box.appendChild(el(doc, 'h3', { text: t('importExport.title') }));
      box.appendChild(el(doc, 'p', { text: t('importExport.exportHint') }));
      box.appendChild(UI.shared.button(doc, t('importExport.exportButton'), function () {
        self.ctx.client.sendCommand('storage:export', {}).then(function (res) {
          if (!res || !res.ok) throw new Error((res && res.error) || 'Export failed');
          var date = new Date().toISOString().slice(0, 10);
          return self.ctx.client.sendCommand('download:export', {
            filename: 'sp-automations-export-' + date + '.json',
            data: JSON.stringify(res.payload, null, 2),
          });
        }).catch(function (e) {
          self.ctx.showError(UI.t('errors.commandFailed', { message: UI.shared.errorText(e) }));
        });
      }));
      box.appendChild(el(doc, 'h4', { text: t('importExport.importTitle') }));
      var ta = el(doc, 'textarea', { className: 'spa-input spa-textarea', placeholder: t('importExport.importPaste'), 'aria-label': t('importExport.importPaste') });
      var file = el(doc, 'input', { type: 'file', accept: '.json,application/json', 'aria-label': t('importExport.importFile') });
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () { ta.value = String(reader.result || ''); };
        reader.onerror = function () { self.ctx.showError('File could not be read'); };
        reader.readAsText(f);
      });
      var report = el(doc, 'div', { className: 'spa-import-report', role: 'status' });
      var rep = this.state.importReport;
      if (rep) {
        report.appendChild(UI.shared.inlineMessage(doc, rep.text, rep.kind));
        if (rep.settingsApplied) report.appendChild(UI.shared.inlineMessage(doc, t('importExport.settingsApplied'), 'ok'));
        (rep.skipped || []).forEach(function (s) {
          report.appendChild(el(doc, 'p', { className: 'spa-skipped', text: (s.name || ('#' + s.index)) + ': ' + s.reason }));
        });
      }
      box.appendChild(file);
      box.appendChild(ta);
      box.appendChild(UI.shared.button(doc, t('importExport.importButton'), function () {
        var data = ta.value.trim();
        if (!data) {
          UI.dom.clear(report);
          report.appendChild(UI.shared.inlineMessage(doc, UI.t('common.none') + ': ' + UI.t('importExport.importPaste'), 'error'));
          return;
        }
        self.ctx.client.sendCommand('storage:import', { data: data }).then(function (res) {
          if (!res || !res.ok) {
            self.state.importReport = { kind: 'error', text: (res && (res.errors || [res.error] || []).join('; ')) || 'Import failed', skipped: [] };
            self.render();
            return undefined;
          }
          self.state.importReport = {
            kind: 'ok',
            text: t('importExport.importDone', { imported: res.imported, skipped: (res.skipped || []).length }),
            settingsApplied: !!res.settingsApplied,
            skipped: res.skipped || [],
          };
          return self.reload();
        }).catch(function (e) {
          self.state.importReport = { kind: 'error', text: UI.t('errors.commandFailed', { message: UI.shared.errorText(e) }), skipped: [] };
          self.render();
        });
      }));
      box.appendChild(report);
      return box;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
