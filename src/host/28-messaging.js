(function (SpA) {
  'use strict';

  var U = SpA.util;

  function reqString(p, key, allowEmpty) {
    if (typeof p[key] !== 'string' || (!allowEmpty && p[key].length === 0)) return key + ' must be a non-empty string';
    return null;
  }

  var COMMANDS = {
    'automations:get': { validate: function () { return null; } },
    'automations:save': {
      validate: function (p) {
        if (!U.isPlainObject(p.automation)) return 'automation must be an object';
        if (p.confirmIrreversible !== undefined && typeof p.confirmIrreversible !== 'boolean') return 'confirmIrreversible must be true or false';
        return null;
      },
    },
    'automations:delete': { validate: (p) => reqString(p, 'id') },
    'automations:duplicate': { validate: (p) => reqString(p, 'id') },
    'automations:toggle': {
      validate: function (p) {
        var e = reqString(p, 'id');
        if (e) return e;
        if (typeof p.isEnabled !== 'boolean') return 'isEnabled must be true or false';
        return null;
      },
    },
    'automations:run': {
      validate: function (p) {
        var e = reqString(p, 'id');
        if (e) return e;
        if (p.mode !== undefined && p.mode !== 'run' && p.mode !== 'dry') return 'mode must be "run" or "dry"';
        if (p.targetTaskId !== undefined && typeof p.targetTaskId !== 'string') return 'targetTaskId must be a string';
        return null;
      },
    },
    'history:get': {
      validate: function (p) {
        if (p.automationId !== undefined && typeof p.automationId !== 'string') return 'automationId must be a string';
        if (p.limit !== undefined && (!U.isFiniteNum(p.limit) || Math.floor(p.limit) !== p.limit || p.limit < 1 || p.limit > 500)) return 'limit must be an integer 1..500';
        return null;
      },
    },
    'history:clear': { validate: function () { return null; } },
    'history:rerun': { validate: (p) => reqString(p, 'entryId') },
    'diag:get': { validate: function () { return null; } },
    'diag:actionlog': {
      validate: function (p) {
        if (typeof p.enabled !== 'boolean') return 'enabled must be true or false';
        return null;
      },
    },
    'folders:get': { validate: function () { return null; } },
    'templates:list': { validate: function () { return null; } },
    'templates:instantiate': { validate: (p) => reqString(p, 'templateId') },
    'storage:export': { validate: function () { return null; } },
    'storage:import': {
      validate: function (p) {
        if (p.data === undefined) return 'data is required';
        if (typeof p.data !== 'string' && !Array.isArray(p.data) && !U.isPlainObject(p.data)) return 'data must be JSON text, an array or an object';
        return null;
      },
    },
    'download:export': {
      validate: function (p) {
        var e = reqString(p, 'filename');
        if (e) return e;
        return reqString(p, 'data');
      },
    },
    'shortcuts:register': { validate: (p) => reqString(p, 'automationId') },
    'shortcuts:unregister': { validate: (p) => reqString(p, 'id') },
  };

  function createRouter(handlers) {
    handlers = handlers || {};
    return {
      commands: Object.keys(COMMANDS),
      isKnown: function (type) {
        return U.hasOwn(COMMANDS, type);
      },
      handle: async function (message) {
        if (!U.isPlainObject(message)) throw new Error('Invalid command message');
        if (typeof message.type !== 'string' || !message.type) throw new Error('Command type is required');
        var def = COMMANDS[message.type];
        if (!def) throw new Error('Unknown command: ' + message.type);
        var payload = message.payload === undefined ? {} : message.payload;
        if (!U.isPlainObject(payload) && message.type !== 'storage:import') {
          throw new Error('Invalid payload for ' + message.type + ': must be an object');
        }
        var normalized = U.isPlainObject(payload) ? payload : { data: payload };
        var err = def.validate(normalized);
        if (err) throw new Error('Invalid payload for ' + message.type + ': ' + err);
        var fn = handlers[message.type];
        if (typeof fn !== 'function') throw new Error('Command is not handled: ' + message.type);
        return await fn(normalized, message.type);
      },
    };
  }

  SpA.messaging = {
    COMMANDS: COMMANDS,
    createRouter: createRouter,
  };
})(SpA);
