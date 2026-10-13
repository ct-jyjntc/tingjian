/**
 * 练习打卡的展示数据：连续天数、本周七天、最近 75 天热力图。
 * 只从听写记录的开始时间推算，不额外存储；按设备本地日期分天。
 */
export type PracticeRecord = { started: number; count: number };

export type WeekDay = {
  label: string;
  done: boolean;
  today: boolean;
  future: boolean;
};

export type PracticeStats = {
  streak: number;
  week: WeekDay[];
  weekItems: number;
  heat: number[];
  monthDays: number;
};

export const HEAT_DAYS = 75;
const weekLabels = ["一", "二", "三", "四", "五", "六", "日"];

function startOfDay(time: number) {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayKey(time: number) {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function shift(day: number, days: number) {
  // setDate keeps local midnight across daylight-saving changes.
  const date = new Date(day);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

export function practiceStats(
  records: PracticeRecord[],
  now = Date.now(),
): PracticeStats {
  const perDay = new Map<string, number>();
  for (const record of records) {
    if (!Number.isFinite(record.started) || record.started > now) continue;
    const key = dayKey(record.started);
    perDay.set(key, (perDay.get(key) || 0) + Math.max(0, record.count || 0));
  }
  const practiced = (day: number) => perDay.has(dayKey(day));
  const today = startOfDay(now);

  // A streak still counts when today has not been practised yet.
  let streak = 0;
  for (
    let day = practiced(today) ? today : shift(today, -1);
    practiced(day);
    day = shift(day, -1)
  )
    streak++;

  const weekday = (new Date(today).getDay() + 6) % 7;
  const monday = shift(today, -weekday);
  let weekItems = 0;
  const week = weekLabels.map((label, index) => {
    const day = shift(monday, index);
    weekItems += perDay.get(dayKey(day)) || 0;
    return {
      label,
      done: practiced(day),
      today: day === today,
      future: day > today,
    };
  });

  const heat: number[] = [];
  for (let offset = HEAT_DAYS - 1; offset >= 0; offset--) {
    const items = perDay.get(dayKey(shift(today, -offset))) || 0;
    heat.push(items === 0 ? 0 : items < 10 ? 1 : items < 25 ? 2 : 3);
  }

  const month = new Date(today);
  let monthDays = 0;
  for (
    let day = new Date(month.getFullYear(), month.getMonth(), 1).getTime();
    day <= today;
    day = shift(day, 1)
  )
    if (practiced(day)) monthDays++;

  return { streak, week, weekItems, heat, monthDays };
}

/** Accuracy → 0–3 stars for the kids result page (≥90% three, ≥60% two, else one). */
export function starCount(correct: number, checked: number) {
  if (checked <= 0) return 0;
  const rate = correct / checked;
  return rate >= 0.9 ? 3 : rate >= 0.6 ? 2 : 1;
}
