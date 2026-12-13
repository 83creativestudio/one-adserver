const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Nicosia' });
export function shopDay(now = new Date()) {
  return calendar.format(now);
}
