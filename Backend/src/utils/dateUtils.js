const DEFAULT_TZ = process.env.TIMEZONE || 'Asia/Kolkata';

function getDateStringInTZ(date = new Date(), timeZone = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year').value;
  const month = parts.find((p) => p.type === 'month').value;
  const day = parts.find((p) => p.type === 'day').value;
  return `${year}-${month}-${day}`;
}

function getTimeStringInTZ(date = new Date(), timeZone = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const hour = parts.find((p) => p.type === 'hour').value;
  const minute = parts.find((p) => p.type === 'minute').value;
  return `${hour}:${minute}`;
}

function formatReadableTime(date, timeZone = DEFAULT_TZ) {
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(date));
}

function isTimeAfter(timeHHMM, thresholdHHMM) {
  if (!timeHHMM || !thresholdHHMM) return false;
  const [h1, m1] = timeHHMM.split(':').map(Number);
  const [h2, m2] = thresholdHHMM.split(':').map(Number);
  return h1 * 60 + m1 > h2 * 60 + m2;
}

function formatDurationMinutes(minutes) {
  if (!minutes || minutes <= 0) return '—';
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${mins}m`;
}

function getMonthDateRange(yearMonth) {
  // yearMonth: YYYY-MM
  const [year, month] = yearMonth.split('-').map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${year}-${String(month).padStart(2, '0')}-01`,
    endDate: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
    daysInMonth: lastDay,
  };
}

function getWeekStartDate(todayStr) {
  const [y, m, d] = todayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun, 1=Mon
  const diff = day === 0 ? 6 : day - 1; // Monday start
  dt.setUTCDate(dt.getUTCDate() - diff);
  return dt.toISOString().slice(0, 10);
}

function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDaysToDateString(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0)));
  return dt.toISOString().slice(0, 10);
}

function diffDays(startStr, endStr) {
  const [y1, m1, d1] = startStr.split('-').map(Number);
  const [y2, m2, d2] = endStr.split('-').map(Number);
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((ms2 - ms1) / (24 * 60 * 60 * 1000));
}

function getDayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
}

function getDaysInMonth(year, month) {
  // month is 1-indexed (1..12)
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function clampDateToMonth(year, month, dayOfMonth) {
  const maxDay = getDaysInMonth(year, month);
  const clamped = Math.min(Math.max(1, Number(dayOfMonth) || 1), maxDay);
  return `${year}-${String(month).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

function getPrevMonth(yearMonth) {
  const [y, m] = yearMonth.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

function getNextMonth(yearMonth) {
  const [y, m] = yearMonth.split('-').map(Number);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

function getTomorrowDateStringInTZ(date = new Date(), timeZone = DEFAULT_TZ) {
  return addDaysToDateString(getDateStringInTZ(date, timeZone), 1);
}

module.exports = {
  DEFAULT_TZ,
  getDateStringInTZ,
  getTimeStringInTZ,
  formatReadableTime,
  isTimeAfter,
  formatDurationMinutes,
  getMonthDateRange,
  getWeekStartDate,
  isValidDateString,
  addDaysToDateString,
  diffDays,
  getDayOfWeek,
  getDaysInMonth,
  clampDateToMonth,
  getPrevMonth,
  getNextMonth,
  getTomorrowDateStringInTZ,
};
