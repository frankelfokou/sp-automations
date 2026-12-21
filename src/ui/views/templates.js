(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});
  UI.views = UI.views || {};

  function el(doc, tag, attrs, children) {
    return UI.dom.el(doc, tag, attrs, children);
  }

  UI.views.templates = {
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
      var res = await ctx.client.sendCommand('templates:list', {});
      if (!this.alive) return;
      this.render((res && res.templates) || []);
    },
    leave() { this.alive = false; },
    refresh() {},

    render(templates) {
      var doc = this.ctx.doc;
      var self = this;
      var t = UI.t;
      UI.dom.clear(this.root);
      this.root.appendChild(el(doc, 'h2', { text: t('templates.title') }));
      this.root.appendChild(el(doc, 'p', { text: t('templates.intro') }));
      var list = el(doc, 'div', { className: 'spa-list' });
      if (!templates.length) {
        list.appendChild(UI.shared.inlineMessage(doc, t('templates.intro'), 'info'));
      }
      templates.forEach(function (tpl) {
        var card = el(doc, 'article', { className: 'spa-card', 'data-template': tpl.id }, [
          el(doc, 'h3', { text: tpl.name || tpl.id }),
          el(doc, 'p', { text: tpl.description || '' }),
          UI.shared.button(doc, t('templates.useTemplate'), function () {
            self.ctx.navigate('builder/new?template=' + encodeURIComponent(tpl.id));
          }, { className: 'spa-btn spa-btn-primary' }),
        ]);
        list.appendChild(card);
      });
      this.root.appendChild(list);
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
