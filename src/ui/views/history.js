(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});
  UI.views = UI.views || {};

  function el(doc, tag, attrs, children) {
    return UI.dom.el(doc, tag, attrs, children);
  }

  UI.views.history = {
    root: null,
    ctx: null,
    alive: false,
    filter: '',
    automations: [],
    entries: [],
    expanded: {},
    poll: null,

    async enter(rootEl, ctx) {
      this.root = rootEl;
      this.ctx = ctx;
      this.alive = true;
      this.filter = '';
      this.expanded = {};
      var self = this;
      ctx.addCleanup(function () {
        self.alive = false;
        self.stopPoll();
      });
      UI.dom.clear(rootEl);
      rootEl.appendChild(UI.shared.skeleton(ctx.doc, 3));
      var list = await ctx.client.sendCommand('automations:get', {});
      this.automations = (list && list.automations) || [];
      await this.load();
      if (!this.alive) return;
      this.render();
      // Polling only while the view is mounted; cleared on leave.
      this.poll = setInterval(function () {
        if (self.alive) self.load().then(function () { if (self.alive) self.render(); }).catch(function (e) {
          if (typeof console !== 'undefined' && console.error) console.error('[sp-automations] history poll failed', e);
        });
      }, 10000);
      ctx.addCleanup(function () { self.stopPoll(); });
    },
    leave() {
      this.alive = false;
      this.stopPoll();
    },
    stopPoll() {
      if (this.poll !== null) {
        clearInterval(this.poll);
        this.poll = null;
      }
    },
    async refresh() {
      if (!this.alive) return;
      await this.load();
      if (this.alive) this.render();
    },
    async load() {
      var payload = { limit: 100 };
      if (this.filter) payload.automationId = this.filter;
      var res = await this.ctx.client.sendCommand('history:get', payload);
      this.entries = (res && res.entries) || [];
      UI.state.dateCache = UI.state.dateCache || {};
      for (var i = 0; i < this.entries.length; i++) {
        var at = this.entries[i].at;
        if (at && !UI.state.dateCache[at]) {
          try {
            var f = await UI.shared.fmtDate(this.ctx, at);
            UI.state.dateCache[at] = f;
          } catch (e) {
            UI.state.dateCache[at] = new Date(at).toISOString().replace('T', ' ').slice(0, 19);
          }
        }
      }
    },

    render() {
      var doc = this.ctx.doc;
      var self = this;
      var t = UI.t;
      UI.dom.clear(this.root);
      this.root.appendChild(el(doc, 'h2', { text: t('history.title') }));

      var toolbar = el(doc, 'div', { className: 'spa-toolbar' });
      var filterSel = UI.shared.select(doc, [{ value: '', label: t('history.filterAll') }].concat(
        this.automations.map(function (r) { return { value: r.id, label: r.name }; }),
      ), this.filter, function (v) {
        self.filter = v;
        self.load().then(function () { if (self.alive) self.render(); }).catch(function (e) {
          self.ctx.showError(UI.shared.errorText(e));
        });
      }, { 'aria-label': t('history.filterLabel') });
      toolbar.appendChild(UI.shared.fieldLabel(doc, t('history.filterLabel'), filterSel));
      toolbar.appendChild(UI.shared.button(doc, t('history.clear'), function () {
        UI.shared.confirmInline(doc, toolbar, t('history.clearConfirm'), function () {
          self.ctx.client.sendCommand('history:clear', {}).then(function () { return self.refresh(); }).catch(function (e) {
            self.ctx.showError(UI.shared.errorText(e));
          });
        });
      }, { className: 'spa-btn spa-btn-danger' }));
      this.root.appendChild(toolbar);

      if (!this.entries.length) {
        this.root.appendChild(UI.shared.inlineMessage(doc, t('history.empty'), 'info'));
        return;
      }
      var list = el(doc, 'div', { className: 'spa-list' });
      this.entries.forEach(function (entry) {
        list.appendChild(self.renderEntry(entry));
      });
      this.root.appendChild(list);
    },

    renderEntry(entry) {
      var doc = this.ctx.doc;
      var self = this;
      var t = UI.t;
      var outcome = UI.shared.outcomeLabel(entry.outcome);
      var card = el(doc, 'article', { className: 'spa-card spa-history-row', 'data-id': entry.id });
      var head = el(doc, 'div', { className: 'spa-card-head' }, [
        el(doc, 'span', { className: 'spa-badge spa-badge-' + entry.outcome, text: outcome }),
        el(doc, 'strong', { text: entry.automationName || entry.automationId || '' }),
        el(doc, 'span', { text: (UI.state.dateCache && UI.state.dateCache[entry.at]) || String(entry.at ? new Date(entry.at).toISOString().replace('T', ' ').slice(0, 19) : '') }),
      ]);
      card.appendChild(head);
      var metaParts = [
        t('history.trigger') + ': ' + (entry.trigger || ''),
        t('history.duration') + ': ' + (entry.durationMs || 0) + ' ms',
      ];
      if (entry.mode) metaParts.push(entry.mode);
      card.appendChild(el(doc, 'p', { className: 'spa-muted', text: metaParts.join(' · ') }));
      if (entry.error) card.appendChild(UI.shared.inlineMessage(doc, entry.error, 'error'));
      if (entry.autoDisabled) card.appendChild(UI.shared.inlineMessage(doc, t('history.autoDisabled'), 'error'));
      if (entry.partial) card.appendChild(UI.shared.inlineMessage(doc, t('history.partial', { remaining: entry.remaining || 0 }), 'info'));

      var actions = entry.actions || [];
      if (actions.length) {
        var open = !!this.expanded[entry.id];
        var toggleBtn = UI.shared.button(doc, t('common.actions') + ' (' + actions.length + ') ' + (open ? '▾' : '▸'), function () {
          self.expanded[entry.id] = !self.expanded[entry.id];
          self.render();
        }, { className: 'spa-btn spa-btn-ghost' });
        card.appendChild(toggleBtn);
        if (open) {
          var ul = el(doc, 'ul', { className: 'spa-action-list' });
          actions.forEach(function (a) {
            ul.appendChild(el(doc, 'li', {
              text: (a.type || '') + ' — ' + (a.outcome || '') + (a.detail ? ': ' + a.detail : ''),
              className: a.error ? 'spa-danger' : '',
            }));
          });
          card.appendChild(ul);
        }
      }
      if (entry.partial || entry.outcome === 'error') {
        card.appendChild(UI.shared.button(doc, t('history.runAgain'), function () {
          self.ctx.client.sendCommand('history:rerun', { entryId: entry.id }).then(function (res) {
            if (!res || res.ok === false) {
              self.ctx.showError((res && res.error) || 'Run failed');
            }
            return self.refresh();
          }).catch(function (e) {
            self.ctx.showError(UI.shared.errorText(e));
          });
        }));
      }
      return card;
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
