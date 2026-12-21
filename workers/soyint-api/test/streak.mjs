import test from 'node:test';
import assert from 'node:assert/strict';
import { streakSummary, validTimezone, calendarDay } from '../src/streak.js';
const at = value => Date.parse(value) / 1000;
test('streak counts validated days once and holds through the next day', () => {
  const days = ['2026-11-25T10:00:00Z','2026-11-26T10:00:00Z','2026-11-26T12:00:00Z','2026-11-27T10:00:00Z'].map(at);
  assert.deepEqual(streakSummary(days, 'UTC', at('2026-11-28T10:00:00Z')), {current:3,longest:3,timezone:'UTC',last_day:'2026-11-27'});
  assert.equal(streakSummary(days, 'UTC', at('2026-11-29T10:00:00Z')).current, 0);
});
test('timezone calendar day uses server timestamps and rejects invalid zones', () => {
  assert.equal(calendarDay(at('2026-11-28T23:30:00Z'), 'Asia/Shanghai'), '2026-11-29');
  assert.equal(calendarDay(at('2026-11-28T23:30:00Z'), 'America/Los_Angeles'), '2026-11-28');
  assert.equal(validTimezone('Asia/Shanghai'), true);
  assert.equal(validTimezone('INVALID/ZONE'), false);
});
