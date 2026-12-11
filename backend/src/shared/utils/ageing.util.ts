export type AgeingBucket =
  'CURRENT' | 'DAYS_1_30' | 'DAYS_31_60' | 'DAYS_61_90' | 'ABOVE_90';

export interface DueDateAgeing {
  days_overdue: number;
  ageing_bucket: AgeingBucket;
  due_date_status: 'WITHIN_TERM' | 'DUE_TODAY' | 'OVERDUE';
}

export function getBusinessDateInIndia(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((value) => value.type === type)?.value ?? '';

  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function getCalendarDateString(value: Date | string): string {
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }

  // PostgreSQL DATE values are parsed as local-midnight Date objects.
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function calendarDayNumber(value: Date | string): number {
  const date = getCalendarDateString(value);
  const [year, month, day] = date.split('-').map(Number);

  return Date.UTC(year, month - 1, day) / 86400000;
}

export function getDueDateAgeing(
  dueDate: Date | string,
  today = getBusinessDateInIndia(),
): DueDateAgeing {
  const dayDifference = calendarDayNumber(today) - calendarDayNumber(dueDate);
  const overdueDays = Math.max(0, dayDifference);

  let ageingBucket: AgeingBucket = 'CURRENT';
  if (overdueDays > 0 && overdueDays <= 30) {
    ageingBucket = 'DAYS_1_30';
  } else if (overdueDays <= 60 && overdueDays > 30) {
    ageingBucket = 'DAYS_31_60';
  } else if (overdueDays <= 90 && overdueDays > 60) {
    ageingBucket = 'DAYS_61_90';
  } else if (overdueDays > 90) {
    ageingBucket = 'ABOVE_90';
  }

  return {
    days_overdue: overdueDays,
    ageing_bucket: ageingBucket,
    due_date_status:
      dayDifference < 0
        ? 'WITHIN_TERM'
        : dayDifference === 0
          ? 'DUE_TODAY'
          : 'OVERDUE',
  };
}
