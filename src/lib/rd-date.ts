const RD_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santo_Domingo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * The Dominican Republic date (YYYY-MM-DD) of a timestamp (AGENTS.md §9). Cutting a UTC
 * timestamp at 10 characters gave the next day for anything after 8 p.m. in RD: an email that
 * arrived at 10:18 p.m. on Dec 1 read "2 dic". A date without time is already an RD date.
 */
export function rdDateOf(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = Date.parse(value);
  return Number.isNaN(time) ? value.slice(0, 10) : RD_DAY.format(time);
}
