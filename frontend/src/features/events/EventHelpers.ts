export const COMMON_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

export function getDefaultTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function getTimezoneOptions(currentTz?: string): string[] {
  const defaultTz = getDefaultTimezone();
  const list = [...COMMON_TIMEZONES];
  if (defaultTz && !list.includes(defaultTz)) {
    list.unshift(defaultTz);
  }
  if (currentTz && !list.includes(currentTz)) {
    list.unshift(currentTz);
  }
  return list;
}

export function formatEventDateTime(iso: string, timezone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  const options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  };
  if (timezone) {
    try {
      return date.toLocaleString(undefined, { ...options, timeZone: timezone });
    } catch {
      return date.toLocaleString(undefined, options);
    }
  }
  return date.toLocaleString(undefined, options);
}

export function isHttpUrl(value: string | null): boolean {
  if (!value) return false;
  return /^https?:\/\//i.test(value.trim());
}
