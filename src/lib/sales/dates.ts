export function toStoreCalendarDate(
  iso: string,
  timeZone: string,
): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime()) || !timeZone.trim()) {
    return null;
  }

  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return null;
  }
}

export function isDateRangeInvalid(from: string, to: string): boolean {
  return Boolean(from && to && from > to);
}

export function matchesStoreDateRange(
  iso: string,
  from: string,
  to: string,
  timeZone: string,
): boolean {
  const day = toStoreCalendarDate(iso, timeZone);
  if (!day) {
    return false;
  }

  if (from && day < from) {
    return false;
  }

  if (to && day > to) {
    return false;
  }

  return true;
}
