(function (root) {
  'use strict';

  var UI = (root.SpAUI = root.SpAUI || {});

  // Client for the plugin iframe: host commands via PLUGIN_MESSAGE, plus a thin
  // whitelist wrapper on the injected PluginAPI. Only window.parent.postMessage
  // is ever touched on the parent window.
  function createClient(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var api = opts.api || (win && win.PluginAPI) || null;
    var timeoutMs = opts.timeoutMs || 30000;
    var messageSeq = 0;
    var hookHandlers = {};

    function sendCommand(type, payload) {
      return new Promise(function (resolve, reject) {
        if (!win || !win.parent || typeof win.parent.postMessage !== 'function') {
          reject(new Error('Host bridge is not available'));
          return;
        }
        messageSeq += 1;
        var messageId = 'm' + Date.now().toString(36) + messageSeq;
        var timer = null;
        function cleanup() {
          if (timer !== null) clearTimeout(timer);
          if (win.removeEventListener) win.removeEventListener('message', onMessage);
        }
        function onMessage(event) {
          var data = event && event.data;
          if (!data || data.messageId !== messageId) return;
          if (data.type === 'PLUGIN_MESSAGE_RESPONSE') {
            cleanup();
            resolve(data.result);
          } else if (data.type === 'PLUGIN_MESSAGE_ERROR') {
            cleanup();
            reject(new Error(data.error || 'Command failed'));
          }
        }
        if (win.addEventListener) win.addEventListener('message', onMessage);
        timer = setTimeout(function () {
          cleanup();
          reject(new Error('Command timed out: ' + type));
        }, timeoutMs);
        win.parent.postMessage(
          {
            type: 'PLUGIN_MESSAGE',
            messageId: messageId,
            message: { type: type, payload: payload === undefined ? {} : payload },
          },
          '*',
        );
      });
    }

    function callApi(method, args) {
      if (!api || typeof api[method] !== 'function') {
        return Promise.reject(new Error('PluginAPI.' + method + ' is not available'));
      }
      try {
        return Promise.resolve(api[method].apply(api, args || []));
      } catch (e) {
        return Promise.reject(e);
      }
    }

    function onHook(hook, handler) {
      if (!api || typeof api.registerHook !== 'function') return false;
      if (!hookHandlers[hook]) hookHandlers[hook] = [];
      hookHandlers[hook].push(handler);
      api.registerHook(hook, function (payload) {
        (hookHandlers[hook] || []).forEach(function (fn) {
          try {
            fn(payload);
          } catch (e) {
            if (root.console && root.console.error) root.console.error('[sp-automations] hook handler failed', e);
          }
        });
      });
      return true;
    }

    function clearHooks() {
      hookHandlers = {};
    }

    return {
      sendCommand: sendCommand,
      callApi: callApi,
      onHook: onHook,
      clearHooks: clearHooks,
      hooks: function () { return Object.keys(hookHandlers); },
      api: api,
    };
  }

  UI.createClient = createClient;

  // Small dependency-free DOM helper shared by the views. Text always goes
  // through textContent (never innerHTML) so user data can never become markup.
  UI.dom = {
    el: function (doc, tag, attrs, children) {
      var node = doc.createElement(tag);
      var a = attrs || {};
      Object.keys(a).forEach(function (k) {
        var v = a[k];
        if (v === undefined || v === null || v === false) return;
        if (k === 'text') node.textContent = String(v);
        else if (k === 'className') node.className = v;
        else if (k === 'value') node.value = v;
        else if (k === 'checked') node.checked = !!v;
        else if (k === 'disabled') node.disabled = !!v;
        else if (k.indexOf('on') === 0 && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'dataset') {
          Object.keys(v).forEach(function (dk) {
            if (node.dataset) node.dataset[dk] = String(v[dk]);
          });
        } else node.setAttribute(k, v === true ? '' : String(v));
      });
      var append = function (list) {
        (Array.isArray(list) ? list : [list]).forEach(function (c) {
          if (c === null || c === undefined || c === false) return;
          if (Array.isArray(c)) {
            append(c);
            return;
          }
          if (typeof c === 'string' || typeof c === 'number') node.appendChild(doc.createTextNode(String(c)));
          else node.appendChild(c);
        });
      };
      if (children !== undefined) append(children);
      return node;
    },
    clear: function (node) {
      while (node && node.firstChild) node.removeChild(node.firstChild);
    },
    toggleClass: function (node, name, on) {
      if (!node) return;
      var parts = String(node.className || '').split(/\s+/).filter(Boolean);
      var at = parts.indexOf(name);
      if (on && at === -1) parts.push(name);
      if (!on && at !== -1) parts.splice(at, 1);
      node.className = parts.join(' ');
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
