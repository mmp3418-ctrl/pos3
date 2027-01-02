export type DatePreset = "today" | "last7" | "month" | "custom";

export const CAFE_TIME_ZONE = "Africa/Tripoli";
export const CAFE_OFFSET = "+02:00";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function cafeParts(instant: Date | number | string): {
  year: number;
  month: number;
  day: number;
  hour: number;
} {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) {
    return { year: 1970, month: 1, day: 1, hour: 0 };
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: CAFE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
  };
}

export function toCafeDate(instant: Date | number | string = Date.now()): string {
  const parts = cafeParts(instant);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function toIsoDate(date: Date): string {
  return toCafeDate(date);
}

export function cafeToday(now: Date | number = Date.now()): string {
  return toCafeDate(now);
}

export function startOfCafeDay(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00.000${CAFE_OFFSET}`);
}

export function endOfCafeDay(isoDate: string): number {
  return Date.parse(`${isoDate}T23:59:59.999${CAFE_OFFSET}`);
}

export function startOfLocalDay(isoDate: string): number {
  return startOfCafeDay(isoDate);
}

export function endOfLocalDay(isoDate: string): number {
  return endOfCafeDay(isoDate);
}

export function parseCafeInstant(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const time = Date.parse(`${trimmed}T12:00:00.000${CAFE_OFFSET}`);
    return Number.isFinite(time) ? time : null;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed) && !/[zZ]$/.test(trimmed) && !/[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const time = Date.parse(`${trimmed}${CAFE_OFFSET}`);
    return Number.isFinite(time) ? time : null;
  }
  const time = Date.parse(trimmed);
  return Number.isFinite(time) ? time : null;
}

export function rangeForPreset(preset: DatePreset, customFrom: string, customTo: string, now: Date | number = Date.now()): {
  from: string;
  to: string;
} {
  const today = cafeToday(now);
  if (preset === "today") {
    return { from: today, to: today };
  }
  if (preset === "last7") {
    return { from: addDays(today, -6), to: today };
  }
  if (preset === "month") {
    return { from: `${today.slice(0, 8)}01`, to: today };
  }
  const from = customFrom || today;
  const to = customTo || today;
  return from <= to ? { from, to } : { from: to, to: from };
}

export function addDays(isoDate: string, days: number): string {
  const noon = Date.parse(`${isoDate}T12:00:00.000${CAFE_OFFSET}`);
  return toCafeDate(noon + days * 86400000);
}

export function inclusiveDayCount(from: string, to: string): number {
  return Math.trunc((startOfCafeDay(to) - startOfCafeDay(from)) / 86400000) + 1;
}

export function previousRange(from: string, to: string): { from: string; to: string } {
  const days = Math.max(1, inclusiveDayCount(from, to));
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(days - 1)), to: prevTo };
}

export function hourBucket(isoTimestamp: string): number {
  const time = parseCafeInstant(isoTimestamp);
  return time === null ? 0 : cafeParts(time).hour;
}

export function inRange(isoTimestamp: string, from: string, to: string): boolean {
  const time = parseCafeInstant(isoTimestamp);
  if (time === null) {
    return false;
  }
  return time >= startOfCafeDay(from) && time <= endOfCafeDay(to);
}

export function formatDateTime(iso: string): string {
  const time = parseCafeInstant(iso);
  if (time === null) {
    return iso;
  }
  return new Intl.DateTimeFormat("ar-LY", {
    timeZone: CAFE_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(time);
}

export function formatTime(iso: string): string {
  const time = parseCafeInstant(iso);
  if (time === null) {
    return iso;
  }
  return new Intl.DateTimeFormat("ar-LY", {
    timeZone: CAFE_TIME_ZONE,
    timeStyle: "short",
  }).format(time);
}
