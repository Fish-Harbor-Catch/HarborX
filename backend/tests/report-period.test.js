import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportPeriod } from '../src/report-period.js';

test('daily reporting uses Colombo calendar boundaries', () => {
  assert.deepEqual(reportPeriod({period:'daily',date:'2026-12-01'}), {period:'daily',timezone:'Asia/Colombo',start:'2026-11-30T18:30:00.000Z',end:'2026-12-01T18:30:00.000Z'});
});
test('weekly reporting starts on Monday across a year boundary', () => {
  const period=reportPeriod({period:'weekly',date:'2027-01-01'});
  assert.equal(period.start,'2026-12-27T18:30:00.000Z'); assert.equal(period.end,'2027-01-03T18:30:00.000Z');
});
test('monthly and custom reports include leap day and the final selected date', () => {
  const month=reportPeriod({period:'monthly',date:'2024-02-20'}),custom=reportPeriod({period:'custom',start_date:'2024-02-29',end_date:'2024-03-01'});
  assert.equal(month.end,'2024-02-29T18:30:00.000Z');assert.equal(custom.start,'2024-02-28T18:30:00.000Z');assert.equal(custom.end,'2024-03-01T18:30:00.000Z');
});
test('invalid and excessive report date ranges are rejected', () => {
  for(const q of [{period:'daily',date:'2025-02-29'},{period:'custom',start_date:'2026-02-02',end_date:'2026-02-01'},{period:'weekly',date:'2026-01-01',end_date:'2026-02-01'},{period:'custom',start_date:'2020-01-01',end_date:'2022-01-01'},{period:'bad',date:'2026-01-01'}]) assert.throws(()=>reportPeriod(q),{status:400});
});
test('report dates reject missing parameters and allow a 366-day inclusive range only', () => {
  assert.throws(()=>reportPeriod({period:'daily'}),{status:400});
  assert.throws(()=>reportPeriod({period:'custom',start_date:'2024-01-01'}),{status:400});
  assert.doesNotThrow(()=>reportPeriod({period:'custom',start_date:'2024-01-01',end_date:'2024-12-31'}));
  assert.throws(()=>reportPeriod({period:'custom',start_date:'2024-01-01',end_date:'2025-01-01'}),{status:400});
});
