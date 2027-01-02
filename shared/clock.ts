const clocks = new Map<string, Intl.DateTimeFormat>();

/** One formatter per time zone and shape: making them is slow, and lists format hundreds of dates. */
export function clockOf(timeZone: string, locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${timeZone}|${locale}|${JSON.stringify(options)}`;
  let clock = clocks.get(key);
  if (!clock) {
    clock = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    clocks.set(key, clock);
  }
  return clock;
}

/** The restaurant's calendar day as YYYY-MM-DD. */
export const dayIn = (timeZone: string, value: string | number | Date = Date.now()) =>
  clockOf(timeZone, 'en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));

/** What the restaurant's clock shows at an instant, read as if it were UTC. */
function wallClock(timeZone: string, at: number): number {
  const parts = clockOf(timeZone, 'en-US', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
}

/** A day and a time on the restaurant's clock ("2026-03-05", "19:30") as an ISO instant, through daylight saving too. */
export function zonedToIso(timeZone: string, day: string, time = '00:00'): string {
  const wanted = Date.parse(`${day}T${time}:00Z`);
  // A second look settles the hours next to a clock change.
  const first = wanted - (wallClock(timeZone, wanted) - wanted);
  return new Date(wanted - (wallClock(timeZone, first) - first)).toISOString();
}

/** The day `count` days after another. Plain calendar arithmetic, so a 23-hour day cannot skip one. */
export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);

/** When something is on the restaurant's clock: the weekday (0 is Sunday) and "19:30". */
export function clockTime(timeZone: string, at: number): { day: number; time: string } {
  const wall = new Date(wallClock(timeZone, at));
  return { day: wall.getUTCDay(), time: wall.toISOString().slice(11, 16) };
}

/** A time zone for a list: "New York (UTC−5)". */
export function zoneLabel(timeZone: string, at: number = Date.now()): string {
  const minutes = Math.round((wallClock(timeZone, at) - at) / 60_000);
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  const city = timeZone.split('/').pop()!.replace(/_/g, ' ');
  return `${city} (UTC${minutes < 0 ? '−' : '+'}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''})`;
}
