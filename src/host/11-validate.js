(function (SpA) {
  'use strict';

  var U = SpA.util;
  var S = SpA.schema;

  function err(list, path, message) {
    list.push(path + ': ' + message);
  }

  // Generic params validation against a registry descriptor.
  function validateParams(params, descriptor, path, errors) {
    var input = U.isPlainObject(params) ? params : {};
    if (params !== undefined && !U.isPlainObject(params)) {
      err(errors, path, 'must be an object');
      return {};
    }
    var out = {};
    var desc = descriptor || {};
    Object.keys(input).forEach(function (key) {
      if (!U.hasOwn(desc, key)) err(errors, path + '.' + key, 'unknown parameter');
    });
    Object.keys(desc).forEach(function (key) {
      var d = desc[key];
      var v = U.hasOwn(input, key) ? input[key] : undefined;
      if (v === undefined) {
        if (U.hasOwn(d, 'default')) {
          out[key] = U.clone(d.default);
          return;
        }
        if (d.required) err(errors, path + '.' + key, 'is required');
        return;
      }
      var p = path + '.' + key;
      switch (d.type) {
        case 'string':
          if (typeof v !== 'string') return err(errors, p, 'must be a string');
          if (d.required && v.length === 0) return err(errors, p, 'must not be empty');
          if (v.length > (d.maxLen || S.LIMITS.maxString)) {
            return err(errors, p, 'is too long (max ' + (d.maxLen || S.LIMITS.maxString) + ')');
          }
          if (d.pattern && !new RegExp(d.pattern).test(v)) {
            return err(errors, p, d.patternError || 'has an invalid format');
          }
          out[key] = v;
          return;
        case 'enum':
          if (typeof v !== 'string' || d.values.indexOf(v) === -1) {
            return err(errors, p, 'must be one of: ' + d.values.join(', '));
          }
          out[key] = v;
          return;
        case 'boolean':
          if (typeof v !== 'boolean') return err(errors, p, 'must be true or false');
          out[key] = v;
          return;
        case 'number':
          if (!U.isFiniteNum(v)) return err(errors, p, 'must be a number');
          if (d.integer && Math.floor(v) !== v) return err(errors, p, 'must be an integer');
          if (U.hasOwn(d, 'min') && v < d.min) return err(errors, p, 'must be >= ' + d.min);
          if (U.hasOwn(d, 'max') && v > d.max) return err(errors, p, 'must be <= ' + d.max);
          out[key] = v;
          return;
        case 'string[]':
          if (!Array.isArray(v)) return err(errors, p, 'must be an array of strings');
          var minI = U.hasOwn(d, 'minItems') ? d.minItems : 0;
          var maxI = U.hasOwn(d, 'maxItems') ? d.maxItems : 50;
          if (v.length < minI) return err(errors, p, 'needs at least ' + minI + ' item(s)');
          if (v.length > maxI) return err(errors, p, 'has too many items (max ' + maxI + ')');
          for (var i = 0; i < v.length; i++) {
            if (typeof v[i] !== 'string' || v[i].length === 0) {
              return err(errors, p + '[' + i + ']', 'must be a non-empty string');
            }
            if (v[i].length > S.LIMITS.maxString) {
              return err(errors, p + '[' + i + ']', 'is too long');
            }
            if (d.itemValues && d.itemValues.indexOf(v[i]) === -1) {
              return err(errors, p + '[' + i + ']', 'must be one of: ' + d.itemValues.join(', '));
            }
          }
          out[key] = v.slice();
          return;
        case 'number[]':
          if (!Array.isArray(v)) return err(errors, p, 'must be an array of numbers');
          var minN = U.hasOwn(d, 'minItems') ? d.minItems : 0;
          var maxN = U.hasOwn(d, 'maxItems') ? d.maxItems : 50;
          if (v.length < minN) return err(errors, p, 'needs at least ' + minN + ' item(s)');
          if (v.length > maxN) return err(errors, p, 'has too many items (max ' + maxN + ')');
          for (var j = 0; j < v.length; j++) {
            if (!U.isFiniteNum(v[j]) || (d.itemInteger !== false && Math.floor(v[j]) !== v[j])) {
              return err(errors, p + '[' + j + ']', 'must be an integer');
            }
            if (U.hasOwn(d, 'itemMin') && v[j] < d.itemMin) {
              return err(errors, p + '[' + j + ']', 'must be >= ' + d.itemMin);
            }
            if (U.hasOwn(d, 'itemMax') && v[j] > d.itemMax) {
              return err(errors, p + '[' + j + ']', 'must be <= ' + d.itemMax);
            }
          }
          out[key] = v.slice();
          return;
        case 'any':
          out[key] = U.clone(v);
          return;
        default:
          err(errors, p, 'descriptor type not supported');
      }
    });
    return out;
  }

  var TEMPLATE_FIELDS = {
    'task.setTitle': ['title'],
    'task.setNotes': ['text'],
    'task.create': ['title', 'notes'],
    'ui.snack': ['message'],
    'ui.notify': ['title', 'body'],
    'ui.dialog': ['title', 'message'],
  };

  var RULE_KEYS = ['id', 'name', 'isEnabled', 'trigger', 'conditions', 'actions', 'options', 'meta'];
  var TRIGGER_KEYS = ['type', 'params'];
  var CONDITION_KEYS = ['type', 'params', 'negate'];
  var ACTION_KEYS = ['type', 'params'];
  var OPTION_KEYS = ['onError', 'maxPerMinute'];
  var META_KEYS = ['createdAt', 'updatedAt', 'runCount', 'lastRunAt', 'lastOutcome', 'errorCount'];

  function rejectUnknown(obj, allowed, path, errors) {
    Object.keys(obj).forEach(function (k) {
      if (allowed.indexOf(k) === -1) err(errors, path + '.' + k, 'unknown field');
    });
  }

  function validateEntry(kind, raw, registry, path, errors) {
    var keys = kind === 'trigger' ? TRIGGER_KEYS : kind === 'condition' ? CONDITION_KEYS : ACTION_KEYS;
    if (!U.isPlainObject(raw)) {
      err(errors, path, 'must be an object');
      return null;
    }
    rejectUnknown(raw, keys, path, errors);
    if (typeof raw.type !== 'string' || raw.type.length === 0) {
      err(errors, path + '.type', 'must be a non-empty string');
      return null;
    }
    if (raw.params !== undefined && !U.isPlainObject(raw.params)) {
      err(errors, path + '.params', 'must be an object');
      return null;
    }
    var entry = registry ? U.lookupRegistry(registry, raw.type) : null;
    if (registry && !entry) {
      err(errors, path + '.type', 'unknown ' + kind + ' "' + raw.type + '"');
      return null;
    }
    var descriptor = entry && entry.params ? entry.params : null;
    var params;
    if (descriptor) {
      params = validateParams(raw.params, descriptor, path + '.params', errors);
    } else {
      params = raw.params === undefined ? {} : U.clone(raw.params);
    }
    if (entry && typeof entry.customValidate === 'function') {
      var extra = entry.customValidate(params);
      (extra || []).forEach(function (m) {
        errors.push(path + '.params: ' + m);
      });
    }
    if (kind === 'action' && entry && SpA.templates && TEMPLATE_FIELDS[entry.id]) {
      TEMPLATE_FIELDS[entry.id].forEach(function (field) {
        if (params && typeof params[field] === 'string' && params[field].length) {
          var tv = SpA.templates.validate(params[field]);
          (tv.errors || []).forEach(function (m) {
            err(errors, path + '.params.' + field, m);
          });
        }
      });
    }
    var out = { type: raw.type, params: params };
    if (kind === 'condition') {
      if (raw.negate !== undefined && typeof raw.negate !== 'boolean') {
        err(errors, path + '.negate', 'must be true or false');
        out.negate = false;
      } else {
        out.negate = raw.negate === true;
      }
    }
    return out;
  }

  function validateRule(rule, registries) {
    var errors = [];
    var regs = registries || {};
    if (!U.isPlainObject(rule)) {
      return { ok: false, rule: null, errors: ['rule: must be an object'], irreversible: [] };
    }
    rejectUnknown(rule, RULE_KEYS, 'rule', errors);
    if (typeof rule.id !== 'string' || !/^r_[a-z0-9]{6,20}$/.test(rule.id)) {
      err(errors, 'rule.id', 'must match r_<6..20 lowercase alphanumerics>');
    }
    if (typeof rule.name !== 'string' || rule.name.trim().length === 0) {
      err(errors, 'rule.name', 'is required');
    } else if (rule.name.length > 80) {
      err(errors, 'rule.name', 'is too long (max 80)');
    }
    if (typeof rule.isEnabled !== 'boolean') err(errors, 'rule.isEnabled', 'must be true or false');

    var trigger = validateEntry('trigger', rule.trigger, regs.triggers, 'rule.trigger', errors);

    var conditions = { combinator: 'all', items: [] };
    if (!U.isPlainObject(rule.conditions)) {
      err(errors, 'rule.conditions', 'must be an object');
    } else {
      rejectUnknown(rule.conditions, ['combinator', 'items'], 'rule.conditions', errors);
      if (rule.conditions.combinator !== 'all' && rule.conditions.combinator !== 'any') {
        err(errors, 'rule.conditions.combinator', 'must be "all" or "any"');
      } else {
        conditions.combinator = rule.conditions.combinator;
      }
      if (!Array.isArray(rule.conditions.items)) {
        err(errors, 'rule.conditions.items', 'must be an array');
      } else {
        if (rule.conditions.items.length > S.LIMITS.maxConditions) {
          err(errors, 'rule.conditions.items', 'too many conditions (max ' + S.LIMITS.maxConditions + ')');
        }
        rule.conditions.items.slice(0, S.LIMITS.maxConditions).forEach(function (item, i) {
          var c = validateEntry('condition', item, regs.conditions, 'rule.conditions.items[' + i + ']', errors);
          if (c) conditions.items.push(c);
        });
        if (rule.conditions.items.length > S.LIMITS.maxConditions) {
          // keep normalized under cap
          conditions.items = conditions.items.slice(0, S.LIMITS.maxConditions);
        }
      }
    }

    var actions = [];
    var irreversible = [];
    if (!Array.isArray(rule.actions)) {
      err(errors, 'rule.actions', 'must be an array');
    } else {
      if (rule.actions.length === 0) err(errors, 'rule.actions', 'needs at least one action');
      if (rule.actions.length > S.LIMITS.maxActions) {
        err(errors, 'rule.actions', 'too many actions (max ' + S.LIMITS.maxActions + ')');
      }
      rule.actions.slice(0, S.LIMITS.maxActions).forEach(function (a, i) {
        var va = validateEntry('action', a, regs.actions, 'rule.actions[' + i + ']', errors);
        if (va) {
          actions.push(va);
          var entry = regs.actions ? U.lookupRegistry(regs.actions, va.type) : null;
          if (entry && entry.irreversible) irreversible.push(i);
        }
      });
    }

    var options = { onError: 'continue', maxPerMinute: S.LIMITS.defaultPerMinute };
    if (rule.options !== undefined) {
      if (!U.isPlainObject(rule.options)) {
        err(errors, 'rule.options', 'must be an object');
      } else {
        rejectUnknown(rule.options, OPTION_KEYS, 'rule.options', errors);
        if (rule.options.onError !== undefined) {
          if (rule.options.onError !== 'continue' && rule.options.onError !== 'halt') {
            err(errors, 'rule.options.onError', 'must be "continue" or "halt"');
          } else options.onError = rule.options.onError;
        }
        if (rule.options.maxPerMinute !== undefined) {
          var m = rule.options.maxPerMinute;
          if (!U.isFiniteNum(m) || Math.floor(m) !== m || m < 1 || m > S.LIMITS.maxPerMinute) {
            err(errors, 'rule.options.maxPerMinute', 'must be an integer 1..' + S.LIMITS.maxPerMinute);
          } else options.maxPerMinute = m;
        }
      }
    }

    var meta = S.defaultMeta(0);
    if (rule.meta !== undefined) {
      if (!U.isPlainObject(rule.meta)) {
        err(errors, 'rule.meta', 'must be an object');
      } else {
        rejectUnknown(rule.meta, META_KEYS, 'rule.meta', errors);
        META_KEYS.forEach(function (k) {
          if (rule.meta[k] === undefined) return;
          var v = rule.meta[k];
          if (k === 'lastOutcome') {
            if (S.OUTCOMES.indexOf(v) === -1) err(errors, 'rule.meta.lastOutcome', 'invalid outcome');
            else meta.lastOutcome = v;
          } else if (!U.isFiniteNum(v) || v < 0) {
            err(errors, 'rule.meta.' + k, 'must be a non-negative number');
          } else {
            meta[k] = v;
          }
        });
      }
    }

    var normalized = {
      id: rule.id,
      name: typeof rule.name === 'string' ? rule.name.trim() : rule.name,
      isEnabled: rule.isEnabled === true,
      trigger: trigger || rule.trigger,
      conditions: conditions,
      actions: actions,
      options: options,
      meta: meta,
    };
    return { ok: errors.length === 0, rule: normalized, errors: errors, irreversible: irreversible };
  }

  function validateDoc(doc, registries) {
    var errors = [];
    var normalized = S.emptyDoc();
    if (!U.isPlainObject(doc)) {
      return { ok: false, doc: normalized, errors: ['document: must be an object'] };
    }
    rejectUnknown(doc, ['schemaVersion', 'rules'], 'document', errors);
    if (doc.schemaVersion !== S.SCHEMA_VERSION) {
      err(errors, 'document.schemaVersion', 'must be ' + S.SCHEMA_VERSION);
    }
    if (!Array.isArray(doc.rules)) {
      err(errors, 'document.rules', 'must be an array');
      return { ok: false, doc: normalized, errors: errors };
    }
    if (doc.rules.length > S.LIMITS.maxRules) {
      err(errors, 'document.rules', 'too many automations (max ' + S.LIMITS.maxRules + ')');
    }
    var seen = {};
    doc.rules.slice(0, S.LIMITS.maxRules).forEach(function (rule, i) {
      var r = validateRule(rule, registries);
      if (rule && typeof rule.id === 'string') {
        if (seen[rule.id]) err(errors, 'document.rules[' + i + '].id', 'duplicate id "' + rule.id + '"');
        seen[rule.id] = true;
      }
      r.errors.forEach(function (e) {
        errors.push('document.rules[' + i + '].' + e.replace(/^rule\./, ''));
      });
      if (r.ok) normalized.rules.push(r.rule);
    });
    return { ok: errors.length === 0, doc: normalized, errors: errors };
  }

  function validateSettings(settings) {
    var errors = [];
    var out = S.defaultSettings();
    if (!U.isPlainObject(settings)) return { ok: false, settings: out, errors: ['settings: must be an object'] };
    rejectUnknown(settings, ['language', 'catchUp', 'actionLog'], 'settings', errors);
    if (settings.language !== undefined) {
      if (settings.language !== 'en') err(errors, 'settings.language', 'only "en" is supported');
      else out.language = 'en';
    }
    ['catchUp', 'actionLog'].forEach(function (k) {
      if (settings[k] === undefined) return;
      if (typeof settings[k] !== 'boolean') err(errors, 'settings.' + k, 'must be true or false');
      else out[k] = settings[k];
    });
    return { ok: errors.length === 0, settings: out, errors: errors };
  }

  SpA.validate = {
    params: validateParams,
    rule: validateRule,
    doc: validateDoc,
    settings: validateSettings,
    isIrreversible: function (rule, registries) {
      return validateRule(rule, registries).irreversible.length > 0;
    },
  };
})(SpA);
