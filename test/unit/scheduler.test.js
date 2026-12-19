'use strict';

const assert = require('node:assert/strict');
const { loadHost, plain } = require('../harness');

function fakeTimers(startMs) {
  let cur = startMs;
  let seq = 0;
  const timers = new Map();
  function runDue(target) {
    for (;;) {
      let best = null;
      for (const [id, t] of timers) {
        if (t.at <= target && (!best || t.at < best.t.at)) best = { id, t };
      }
      if (!best) break;
      timers.delete(best.id);
      cur = best.t.at;
      best.t.fn();
    }
    cur = target;
  }
  return {
    now: () => cur,
    setTimeout: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: cur + ms, fn });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
    advance(ms) {
      runDue(cur + ms);
    },
    pending: () => Array.from(timers.values()).map((t) => t.at - cur),
  };
}

module.exports = async function (t) {
  const SpA = loadHost();

  function setup(rules, opts = {}) {
    const ft = fakeTimers(opts.start || Date.parse('2026-12-18T16:59:30')); // Friday
    const state = opts.state || { lastRuns: {} };
    const fired = [];
    const errors = [];
    let persisted = 0;
    const sched = SpA.scheduler.create({
      now: ft.now,
      setTimeout: ft.setTimeout,
      clearTimeout: ft.clearTimeout,
      getDayContext: opts.getDayContext || (() => ({ todayStr: SpA.util.dateStr(ft.now()), startOfNextDayDiffMs: 0 })),
      onTrigger: (ev) => {
        fired.push(plain(ev));
        if (opts.rejectTrigger) return Promise.reject(new Error('trigger boom'));
      },
      onError: (e) => errors.push(e && e.message ? e.message : String(e)),
      state,
      onStateChange: () => { persisted += 1; },
    });
    sched.setRules(rules);
    sched.start();
    return { ft, sched, fired, errors, state, getPersisted: () => persisted };
  }

  const daily = (over = {}) => ({
    id: 'r_daily1', isEnabled: true,
    trigger: { type: 'time.daily', params: { time: '17:00', weekdays: [5], ...(over.params || {}) } },
    ...over,
  });
  const interval = (over = {}) => ({
    id: 'r_int0001', isEnabled: true,
    trigger: { type: 'time.interval', params: { everyMinutes: 15, ...(over.params || {}) } },
    ...over,
  });

  t.test('scheduler: daily next due computed on Friday 17:00', () => {
    const s = setup([daily()]);
    const due = s.sched.nextDue();
    assert.equal(due.length, 1);
    assert.equal(due[0].at, Date.parse('2026-12-18T17:00:00'));
    assert.deepEqual(plain(s.ft.pending()), [30000]);
  });
  t.test('scheduler: daily fires at due time with time and weekday', () => {
    const s = setup([daily()]);
    s.ft.advance(30000);
    assert.equal(s.fired.length, 1);
    assert.equal(s.fired[0].kind, 'time.daily');
    assert.equal(s.fired[0].time, '17:00');
    assert.equal(s.fired[0].weekday, 5);
  });
  t.test('scheduler: daily records lastRuns state and reschedules next week', () => {
    const s = setup([daily()]);
    s.ft.advance(30000);
    assert.ok(s.state.lastRuns['daily:r_daily1']);
    assert.ok(s.getPersisted() >= 1);
    const nextAt = s.sched.nextDue()[0].at;
    assert.equal(nextAt, Date.parse('2026-12-25T17:00:00'));
  });
  t.test('scheduler: daily skips non-allowed weekday', () => {
    const s = setup([daily()], { start: Date.parse('2026-12-19T16:00:00') }); // Saturday
    const nextAt = s.sched.nextDue()[0].at;
    assert.equal(nextAt, Date.parse('2026-12-25T17:00:00'));
  });
  t.test('scheduler: daily after time jumps to next allowed day', () => {
    const r = daily({ params: { time: '09:00', weekdays: [1, 2, 3, 4, 5] } });
    const s = setup([r], { start: Date.parse('2026-12-18T10:00:00') }); // Friday after 9
    const nextAt = s.sched.nextDue()[0].at;
    assert.equal(nextAt, Date.parse('2026-12-21T09:00:00')); // Monday
  });
  t.test('scheduler: disabled rule is not scheduled', () => {
    const r = daily({ isEnabled: false });
    const s = setup([r]);
    assert.equal(s.sched.nextDue().length, 0);
    assert.equal(s.ft.pending().length, 0);
  });
  t.test('scheduler: interval first due after N minutes then repeats', () => {
    const s = setup([interval({ params: { everyMinutes: 5 } })], { start: 1000000 });
    assert.equal(s.sched.nextDue()[0].at, 1000000 + 5 * 60000);
    s.ft.advance(5 * 60000);
    assert.equal(s.fired.length, 1);
    assert.equal(s.fired[0].kind, 'time.interval');
    assert.equal(s.fired[0].everyMinutes, 5);
    assert.equal(s.sched.nextDue()[0].at, 1000000 + 10 * 60000);
  });
  t.test('scheduler: interval skips missed slots after downtime (no catch-up)', () => {
    const start = Date.parse('2026-12-19T12:00:00');
    const state = { lastRuns: { 'interval:r_int0001': start - 3 * 15 * 60000 } };
    const s = setup([interval()], { start, state });
    const due = s.sched.nextDue()[0].at;
    assert.ok(due > start);
    assert.ok(due <= start + 15 * 60000);
  });
  t.test('scheduler: multiple rules picks earliest due', () => {
    const rA = daily({ id: 'r_a00001', params: { time: '17:05', weekdays: [5] } });
    const rB = daily({ id: 'r_b00001', params: { time: '17:00', weekdays: [5] } });
    const s = setup([rA, rB]);
    assert.equal(s.sched.nextDue().length, 2);
    s.ft.advance(30000);
    assert.equal(s.fired.length, 1);
    assert.equal(s.fired[0].time, '17:00');
    assert.equal(s.sched.nextDue().length, 2);
  });
  t.test('scheduler: stop clears pending timer', () => {
    const s = setup([daily()]);
    s.sched.stop();
    assert.equal(s.ft.pending().length, 0);
    s.ft.advance(60000);
    assert.equal(s.fired.length, 0);
    assert.equal(s.sched.isActive(), false);
  });
  t.test('scheduler: setRules removes obsolete schedules', () => {
    const s = setup([daily()]);
    s.sched.setRules([]);
    assert.equal(s.sched.nextDue().length, 0);
    s.ft.advance(60000);
    assert.equal(s.fired.length, 0);
  });
  t.test('scheduler: getDayContext todayStr persisted on change', () => {
    const ft = fakeTimers(Date.parse('2026-12-19T12:00:00'));
    let dc = { todayStr: '2026-12-19', startOfNextDayDiffMs: 0 };
    let state = { lastRuns: {} };
    let writes = 0;
    const sched = SpA.scheduler.create({
      now: ft.now, setTimeout: ft.setTimeout, clearTimeout: ft.clearTimeout,
      getDayContext: () => dc, state, onTrigger: () => {}, onStateChange: () => { writes += 1; },
    });
    sched.setRules([daily()]);
    sched.start();
    assert.equal(state.lastLogicalDay, '2026-12-19');
    assert.ok(writes >= 1);
    dc = { todayStr: '2026-12-20', startOfNextDayDiffMs: 0 };
    sched.reschedule();
    assert.equal(state.lastLogicalDay, '2026-12-20');
  });
  t.test('scheduler: onTrigger rejection goes to onError', async () => {
    const s = setup([daily()], { rejectTrigger: true });
    s.ft.advance(30000);
    await new Promise((r) => setImmediate(r));
    assert.ok(s.errors.some((e) => /trigger boom/.test(e)));
  });
  t.test('scheduler: onTrigger sync throw goes to onError and continues', () => {
    const ft = fakeTimers(Date.parse('2026-12-18T16:59:30'));
    const errors = [];
    const fired = [];
    const sched = SpA.scheduler.create({
      now: ft.now, setTimeout: ft.setTimeout, clearTimeout: ft.clearTimeout,
      onTrigger: () => { fired.push(1); throw new Error('sync boom'); },
      onError: (e) => errors.push(e.message),
    });
    sched.setRules([daily()]);
    sched.start();
    ft.advance(30000);
    assert.equal(fired.length, 1);
    assert.match(errors[0], /sync boom/);
  });
  t.test('scheduler: daily default weekdays when missing', () => {
    const r = { id: 'r_daily2', isEnabled: true, trigger: { type: 'time.daily', params: { time: '09:00' } } };
    const s = setup([r], { start: Date.parse('2026-12-19T09:00:01') }); // Saturday just after
    const nextAt = s.sched.nextDue()[0].at;
    assert.equal(nextAt, Date.parse('2026-12-20T09:00:00')); // Sunday
  });
};
