(function (SpA) {
  'use strict';

  var util = {};

  util.clone = function (v) {
    if (v === undefined) return undefined;
    return JSON.parse(JSON.stringify(v));
  };

  util.isString = function (v) {
    return typeof v === 'string';
  };

  util.isFiniteNum = function (v) {
    return typeof v === 'number' && isFinite(v);
  };

  util.isPlainObject = function (v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  };

  util.hasOwn = function (obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  };

  util.clamp = function (n, min, max) {
    return Math.min(max, Math.max(min, n));
  };

  util.uniq = function (arr) {
    var out = [];
    (arr || []).forEach(function (x) {
      if (out.indexOf(x) === -1) out.push(x);
    });
    return out;
  };

  util.newId = function (prefix) {
    var p = prefix || 'r';
    var body = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    return p + '_' + body.replace(/[^a-z0-9]/g, '').slice(0, 12);
  };

  util.pad2 = function (n) {
    return (n < 10 ? '0' : '') + n;
  };

  util.dateStr = function (ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + util.pad2(d.getMonth() + 1) + '-' + util.pad2(d.getDate());
  };

  util.timeStr = function (ms) {
    var d = new Date(ms);
    return util.pad2(d.getHours()) + ':' + util.pad2(d.getMinutes());
  };

  util.parseDateStr = function (s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return null;
    var p = String(s).split('-').map(Number);
    var d = new Date(p[0], p[1] - 1, p[2]);
    if (d.getFullYear() !== p[0] || d.getMonth() !== p[1] - 1 || d.getDate() !== p[2]) return null;
    return p;
  };

  util.isoWeekday = function (ms) {
    var d = new Date(ms).getDay();
    return d === 0 ? 7 : d;
  };

  util.addDays = function (dateStr, days) {
    var p = util.parseDateStr(dateStr);
    if (!p) return null;
    var d = new Date(p[0], p[1] - 1, p[2] + days);
    return util.dateStr(d.getTime());
  };

  util.escapeHtml = function (s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  util.bytes = function (str) {
    return typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(str).length
      : String(str).length * 2;
  };

  util.assert = function (cond, msg) {
    if (!cond) throw new Error('assertion failed: ' + (msg || ''));
  };

  util.lookupRegistry = function (registry, id) {
    if (!registry) return null;
    if (typeof registry.get === 'function') return registry.get(id) || null;
    return util.hasOwn(registry, id) ? registry[id] : null;
  };

  SpA.util = util;
})(SpA);
