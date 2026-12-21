(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});
  UI.views = UI.views || {};

  function el(doc, tag, attrs, children) {
    return UI.dom.el(doc, tag, attrs, children);
  }

  UI.views.diagnostics = {
    root: null,
    ctx: null,
    alive: false,
    diag: null,

    async enter(rootEl, ctx) {
      this.root = rootEl;
      this.ctx = ctx;
      this.alive = true;
      var self = this;
      ctx.addCleanup(function () { self.alive = false; });
      UI.dom.clear(rootEl);
      rootEl.appendChild(UI.shared.skeleton(ctx.doc, 3));
      await this.load();
      if (this.alive) this.render();
    },
    leave() { this.alive = false; },
    async refresh() {
      if (!this.alive) return;
      await this.load();
      if (this.alive) this.render();
    },
    async load() {
      var res = await this.ctx.client.sendCommand('diag:get', {});
      this.diag = res || {};
    },

    render() {
      var doc = this.ctx.doc;
      var self = this;
      var t = UI.t;
      var d = this.diag || {};
      UI.dom.clear(this.root);
      this.root.appendChild(el(doc, 'h2', { text: t('diagnostics.title') }));
      this.root.appendChild(el(doc, 'p', { className: 'spa-muted', text: t('diagnostics.version') + ': ' + (d.version || '') }));

      // Folders
      var folders = d.folders || {};
      var foldersList = d.foldersList || [];
      var fBox = el(doc, 'section', { className: 'spa-card' }, [
        el(doc, 'h3', { text: t('diagnostics.folders') }),
        UI.shared.inlineMessage(
          doc,
          folders.ok
            ? t('diagnostics.foldersOk') + ' — ' + t('diagnostics.nodes', { n: foldersList.length })
            : t('diagnostics.foldersError') + (folders.error ? ': ' + folders.error : ''),
          folders.ok ? 'ok' : 'error',
        ),
        (folders.lastSuccessAt || folders.at)
          ? el(doc, 'p', { className: 'spa-muted', text: t('diagnostics.lastRefresh') + ': ' + new Date(folders.lastSuccessAt || folders.at).toISOString() })
          : null,
      ]);
      foldersList.forEach(function (f) {
        fBox.appendChild(el(doc, 'p', { className: 'spa-muted', text: (f.path || f.name || f.id) + ' — ' + f.id }));
      });
      fBox.appendChild(UI.shared.button(doc, t('diagnostics.reloadFolders'), function () {
        self.ctx.client.sendCommand('folders:get', {}).then(function () { return self.refresh(); }).catch(function (e) {
          self.ctx.showError(UI.shared.errorText(e));
        });
      }));
      this.root.appendChild(fBox);

      // Storage
      var errors = d.storageErrors || [];
      var warnings = d.warnings || [];
      var sBox = el(doc, 'section', { className: 'spa-card' }, [
        el(doc, 'h3', { text: t('diagnostics.storage') }),
        el(doc, 'h4', { text: t('diagnostics.storageErrors') }),
      ]);
      if (!errors.length) sBox.appendChild(UI.shared.inlineMessage(doc, t('diagnostics.noErrors'), 'ok'));
      errors.forEach(function (e) { sBox.appendChild(UI.shared.inlineMessage(doc, e, 'error')); });
      if (warnings.length) {
        sBox.appendChild(el(doc, 'h4', { text: t('diagnostics.warnings') }));
        warnings.forEach(function (w) { sBox.appendChild(UI.shared.inlineMessage(doc, w, 'info')); });
      }
      (d.historyErrors || []).forEach(function (e) { sBox.appendChild(UI.shared.inlineMessage(doc, e, 'error')); });
      this.root.appendChild(sBox);

      // Scheduler
      var sch = d.scheduler || {};
      var next = (sch.next || []).map(function (n) { return n.ruleId + ' @ ' + new Date(n.at).toISOString(); }).join(', ');
      this.root.appendChild(el(doc, 'section', { className: 'spa-card' }, [
        el(doc, 'h3', { text: t('diagnostics.scheduler') }),
        el(doc, 'p', { text: sch.active ? t('diagnostics.schedulerActive') : t('diagnostics.schedulerInactive') }),
        next ? el(doc, 'p', { className: 'spa-muted', text: t('diagnostics.nextDue') + ': ' + next }) : null,
      ]));

      // Action log
      var al = d.actionLog || { enabled: false, seen: [] };
      var alBox = el(doc, 'section', { className: 'spa-card' }, [el(doc, 'h3', { text: t('diagnostics.actionLog') })]);
      alBox.appendChild(el(doc, 'p', { className: 'spa-muted', text: t('diagnostics.actionLogHint') }));
      alBox.appendChild(UI.shared.checkbox(doc, !!al.enabled, function (checked) {
        self.ctx.client.sendCommand('diag:actionlog', { enabled: checked }).then(function () { return self.refresh(); }).catch(function (e) {
          self.ctx.showError(UI.shared.errorText(e));
        });
      }, t('diagnostics.actionLog')));
      if (al.seen && al.seen.length) {
        alBox.appendChild(el(doc, 'h4', { text: t('diagnostics.actionLogSeen') }));
        var ul = el(doc, 'ul', {});
        al.seen.forEach(function (s) { ul.appendChild(el(doc, 'li', { text: s })); });
        alBox.appendChild(ul);
      }
      this.root.appendChild(alBox);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
