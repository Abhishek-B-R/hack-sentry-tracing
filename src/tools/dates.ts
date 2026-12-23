const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

function isRealDate({ year, month, day }: CalendarDate): boolean {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/**
 * Reads the date formats a model (or a person in India) is likely to send:
 * 2027-02-14, 14-02-2027, 14/02/2027, 14 Feb 2027, 14th February 2027,
 * February 14, 2027. Numeric dates with a leading day are always day-first.
 * Returns undefined when the text is not a real calendar date.
 */
export function parseFlexibleDate(text: string): CalendarDate | undefined {
  const input = text.trim().toLowerCase();
  let candidate: CalendarDate | undefined;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(input);
  const dayFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(input);
  const dayMonthName = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?,?\s+(\d{4})$/.exec(input);
  const monthNameDay = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(input);

  if (iso) {
    candidate = { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  } else if (dayFirst) {
    candidate = { year: Number(dayFirst[3]), month: Number(dayFirst[2]), day: Number(dayFirst[1]) };
  } else if (dayMonthName) {
    const month = MONTHS[dayMonthName[2] ?? ""];
    if (month) candidate = { year: Number(dayMonthName[3]), month, day: Number(dayMonthName[1]) };
  } else if (monthNameDay) {
    const month = MONTHS[monthNameDay[1] ?? ""];
    if (month) candidate = { year: Number(monthNameDay[3]), month, day: Number(monthNameDay[2]) };
  }
  return candidate && isRealDate(candidate) ? candidate : undefined;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export function toIsoDate(date: CalendarDate): string {
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`;
}

/** The format the venue booking sheets use: DD-MM-YYYY. */
export function toSheetDate(date: CalendarDate): string {
  return `${pad(date.day)}-${pad(date.month)}-${date.year}`;
}
