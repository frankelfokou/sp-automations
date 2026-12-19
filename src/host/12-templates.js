(function (SpA) {
  'use strict';

  var U = SpA.util;

  var WHITELIST = [
    'task.title',
    'task.notes',
    'task.id',
    'task.project.title',
    'task.folder.name',
    'task.dueDay',
    'project.title',
    'folder.name',
    'tag.title',
    'today',
    'now',
    'time',
    'trigger.type',
    'rule.name',
  ];

  var TOKEN_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;

  function tokenize(template) {
    var tokens = [];
    var m;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(template)) !== null) tokens.push(m[1]);
    return tokens;
  }

  function scanSyntax(template) {
    if (typeof template !== 'string') return ['must be a string'];
    if (template.length > 400) return ['is too long (max 400)'];
    var residue = template.replace(TOKEN_RE, '');
    if (residue.indexOf('{{') !== -1 || residue.indexOf('}}') !== -1) {
      return ['has unbalanced template braces'];
    }
    return [];
  }

  function validate(template) {
    var errors = scanSyntax(template);
    var tokens = typeof template === 'string' ? tokenize(template) : [];
    tokens.forEach(function (t) {
      if (WHITELIST.indexOf(t) === -1) errors.push('unknown template variable "' + t + '"');
    });
    return { ok: errors.length === 0, errors: errors, tokens: tokens };
  }

  function getPath(vars, token) {
    var parts = token.split('.');
    var cur = vars;
    for (var i = 0; i < parts.length; i++) {
      if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  function render(template, vars) {
    if (typeof template !== 'string') return { text: '', missing: [], unknown: [] };
    var missing = [];
    var unknown = [];
    var text = template.replace(TOKEN_RE, function (_m, token) {
      if (WHITELIST.indexOf(token) === -1) {
        unknown.push(token);
        missing.push(token);
        return '';
      }
      var v = getPath(vars || {}, token);
      if (v === undefined || v === null || v === '') {
        missing.push(token);
        return '';
      }
      return String(v);
    });
    return { text: text, missing: missing, unknown: unknown };
  }

  SpA.templates = {
    WHITELIST: WHITELIST.slice(),
    validate: validate,
    render: render,
    tokens: tokenize,
  };
})(SpA);
