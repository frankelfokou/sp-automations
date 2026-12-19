(function (SpA) {
  'use strict';

  var U = SpA.util;

  function isoWeekdayFromDateStr(dateStr) {
    var p = U.parseDateStr(dateStr);
    if (!p) return U.isoWeekday(Date.now());
    var d = new Date(p[0], p[1] - 1, p[2]);
    var w = d.getDay();
    return w === 0 ? 7 : w;
  }

  function create(opts) {
    opts = opts || {};
    var nowFn = opts.now || function () { return Date.now(); };
    var setT = opts.setTimeout || setTimeout;
    var clearT = opts.clearTimeout || clearTimeout;
    var getDayContext = opts.getDayContext || function () {
      var n = nowFn();
      return { todayStr: U.dateStr(n), startOfNextDayDiffMs: 0 };
    };
    var onTrigger = opts.onTrigger || function () {};
    var onError = opts.onError || function () {};
    var state = opts.state || { lastRuns: {} };
    if (!state.lastRuns) state.lastRuns = {};
    var persist = opts.onStateChange || function () {};

    var rules = [];
    var active = false;
    var timer = null;
    var dueMap = {};

    function dailyNext(rule, now) {
      var time = (rule.trigger.params && rule.trigger.params.time) || '09:00';
      var parts = time.split(':').map(Number);
      var weekdays = (rule.trigger.params && rule.trigger.params.weekdays) || [1, 2, 3, 4, 5, 6, 7];
      var base = new Date(now);
      for (var add = 0; add < 400; add++) {
        var d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + add, parts[0], parts[1], 0, 0);
        var ts = d.getTime();
        if (ts <= now) continue;
        var iso = U.isoWeekday(ts);
        if (weekdays.indexOf(iso) === -1) continue;
        var stamp = U.dateStr(ts) + ' ' + time;
        if (state.lastRuns['daily:' + rule.id] === stamp) continue;
        return { at: ts, stamp: stamp };
      }
      return null;
    }

    function intervalNext(rule, now) {
      var mins = (rule.trigger.params && rule.trigger.params.everyMinutes) || 15;
      var ms = mins * 60000;
      var key = 'interval:' + rule.id;
      var last = state.lastRuns[key];
      if (typeof last === 'number') {
        var next = last + ms;
        while (next <= now) next += ms;
        return { at: next, stamp: next };
      }
      return { at: now + ms, stamp: null };
    }

    function nextFor(rule, now) {
      var t = rule.trigger && rule.trigger.type;
      if (t === 'time.daily') return dailyNext(rule, now);
      if (t === 'time.interval') return intervalNext(rule, now);
      return null;
    }

    function clearTimer() {
      if (timer !== null) {
        try {
          clearT(timer);
        } catch (e) {
          onError(e);
        }
        timer = null;
      }
    }

    function reschedule() {
      clearTimer();
      dueMap = {};
      if (!active) return;
      var now = nowFn();
      var dc = getDayContext();
      if (dc && dc.todayStr && state.lastLogicalDay !== dc.todayStr) {
        state.lastLogicalDay = dc.todayStr;
        persist(state);
      }
      var earliest = null;
      rules.forEach(function (rule) {
        if (!rule || !rule.isEnabled) return;
        var n = nextFor(rule, now);
        if (!n) return;
        dueMap[rule.id] = { at: n.at, stamp: n.stamp, rule: rule };
        if (earliest === null || n.at < earliest) earliest = n.at;
      });
      if (earliest === null) return;
      var delay = Math.max(0, earliest - now);
      timer = setT(function () {
        timer = null;
        fireDue();
      }, Math.min(delay, 2147483647));
    }

    function fireDue() {
      var now = nowFn();
      var fired = [];
      Object.keys(dueMap).forEach(function (ruleId) {
        var item = dueMap[ruleId];
        if (!item || item.at > now) return;
        var rule = item.rule;
        if (!rule.isEnabled) return;
        var kind = rule.trigger.type === 'time.daily' ? 'time.daily' : 'time.interval';
        var params = rule.trigger.params || {};
        if (kind === 'time.daily') state.lastRuns['daily:' + rule.id] = item.stamp || (U.dateStr(now) + ' ' + params.time);
        else state.lastRuns['interval:' + rule.id] = now;
        persist(state);
        var ev = kind === 'time.daily'
          ? { kind: 'time.daily', time: params.time, weekday: U.isoWeekday(now), ruleId: rule.id, source: 'scheduler' }
          : { kind: 'time.interval', everyMinutes: params.everyMinutes, ruleId: rule.id, source: 'scheduler' };
        fired.push(ev);
        try {
          var r = onTrigger(ev);
          if (r && typeof r.catch === 'function') r.catch(function (e) { onError(e); });
        } catch (e) {
          onError(e);
        }
      });
      reschedule();
      return fired;
    }

    return {
      setRules: function (nextRules) {
        rules = (nextRules || []).slice();
        reschedule();
      },
      start: function () {
        active = true;
        reschedule();
      },
      stop: function () {
        active = false;
        clearTimer();
      },
      reschedule: reschedule,
      fireDue: fireDue,
      nextDue: function () {
        return Object.keys(dueMap).map(function (id) {
          return { ruleId: id, at: dueMap[id].at };
        });
      },
      isActive: function () {
        return active;
      },
      _state: function () {
        return state;
      },
    };
  }

  SpA.scheduler = {
    create: create,
    isoWeekdayFromDateStr: isoWeekdayFromDateStr,
  };
})(SpA);
