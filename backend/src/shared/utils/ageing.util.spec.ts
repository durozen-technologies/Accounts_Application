import { describe, expect, it } from 'vitest';
import {
  getBusinessDateInIndia,
  getCalendarDateString,
  getDueDateAgeing,
} from './ageing.util';

describe('due-date ageing', () => {
  it('uses the Asia/Kolkata calendar date', () => {
    expect(getBusinessDateInIndia(new Date('2026-12-14T19:00:00.000Z'))).toBe(
      '2026-12-15',
    );
  });

  it('preserves PostgreSQL date values represented as local Date objects', () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';

    try {
      expect(getCalendarDateString(new Date(2026, 11, 12))).toBe('2026-12-12');
    } finally {
      if (previousTimezone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTimezone;
      }
    }
  });

  it.each([
    ['2026-12-16', 0, 'CURRENT', 'WITHIN_TERM'],
    ['2026-12-15', 0, 'CURRENT', 'DUE_TODAY'],
    ['2026-12-14', 1, 'DAYS_1_30', 'OVERDUE'],
    ['2026-11-15', 30, 'DAYS_1_30', 'OVERDUE'],
    ['2026-11-14', 31, 'DAYS_31_60', 'OVERDUE'],
    ['2026-10-16', 60, 'DAYS_31_60', 'OVERDUE'],
    ['2026-10-15', 61, 'DAYS_61_90', 'OVERDUE'],
    ['2026-09-16', 90, 'DAYS_61_90', 'OVERDUE'],
    ['2026-09-15', 91, 'ABOVE_90', 'OVERDUE'],
  ] as const)(
    'classifies due date %s',
    (dueDate, daysOverdue, ageingBucket, dueDateStatus) => {
      expect(getDueDateAgeing(dueDate, '2026-12-15')).toEqual({
        days_overdue: daysOverdue,
        ageing_bucket: ageingBucket,
        due_date_status: dueDateStatus,
      });
    },
  );
});
