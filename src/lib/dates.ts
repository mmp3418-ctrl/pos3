export type DatePreset = "today" | "last7" | "month" | "custom";

export function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function startOfLocalDay(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1, 0, 0, 0, 0).getTime();
}

export function endOfLocalDay(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, (month ?? 1) - 1, day ?? 1, 23, 59, 59, 999).getTime();
}

export function rangeForPreset(preset: DatePreset, customFrom: string, customTo: string): {
  from: string;
  to: string;
} {
  const today = toIsoDate(new Date());
  if (preset === "today") {
    return { from: today, to: today };
  }
  if (preset === "last7") {
    const from = new Date();
    from.setDate(from.getDate() - 6);
    return { from: toIsoDate(from), to: today };
  }
  if (preset === "month") {
    const now = new Date();
    return { from: toIsoDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
  }
  const from = customFrom || today;
  const to = customTo || today;
  return from <= to ? { from, to } : { from: to, to: from };
}

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return toIsoDate(new Date(year, (month ?? 1) - 1, (day ?? 1) + days));
}

export function inclusiveDayCount(from: string, to: string): number {
  return Math.trunc((startOfLocalDay(to) - startOfLocalDay(from)) / 86400000) + 1;
}

export function previousRange(from: string, to: string): { from: string; to: string } {
  const days = Math.max(1, inclusiveDayCount(from, to));
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(days - 1)), to: prevTo };
}

export function hourBucket(isoTimestamp: string): number {
  const date = new Date(isoTimestamp);
  return Number.isNaN(date.getTime()) ? 0 : date.getHours();
}

export function inRange(isoTimestamp: string, from: string, to: string): boolean {
  const time = Date.parse(isoTimestamp);
  if (!Number.isFinite(time)) {
    return false;
  }
  return time >= startOfLocalDay(from) && time <= endOfLocalDay(to);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("ar-LY", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("ar-LY", { timeStyle: "short" }).format(date);
}
