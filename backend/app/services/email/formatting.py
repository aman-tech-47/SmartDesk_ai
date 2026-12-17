from __future__ import annotations

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def ensure_utc_dt(dt: datetime | None) -> datetime | None:
    """Ensure datetimes are timezone-aware UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def format_datetime_label(
    dt: datetime | None, timezone_name: str = "UTC"
) -> str | None:
    """Format a UTC datetime cleanly in the requested IANA timezone (fallback UTC)."""
    aware = ensure_utc_dt(dt)
    if aware is None:
        return None
    tz_label = timezone_name or "UTC"
    try:
        tz = ZoneInfo(tz_label)
    except (ZoneInfoNotFoundError, ValueError):
        tz = UTC
        tz_label = "UTC"
    local_dt = aware.astimezone(tz)
    return f"{local_dt.strftime('%Y-%m-%d %H:%M')} {tz_label}"


def format_date_label(value: date | None) -> str | None:
    """Format an optional date as YYYY-MM-DD."""
    if value is None:
        return None
    return value.strftime("%Y-%m-%d")


def format_event_schedule(
    starts_at: datetime, ends_at: datetime, timezone_name: str = "UTC"
) -> tuple[str, str]:
    """Return (event_date, event_time_range) formatted in event's timezone."""
    start_utc = ensure_utc_dt(starts_at)
    end_utc = ensure_utc_dt(ends_at)
    assert start_utc is not None and end_utc is not None
    tz_label = timezone_name or "UTC"
    try:
        tz = ZoneInfo(tz_label)
    except (ZoneInfoNotFoundError, ValueError):
        tz = UTC
        tz_label = "UTC"

    local_start = start_utc.astimezone(tz)
    local_end = end_utc.astimezone(tz)
    date_label = local_start.strftime("%Y-%m-%d")
    if local_end.date() != local_start.date():
        date_label = f"{local_start.strftime('%Y-%m-%d')} to {local_end.strftime('%Y-%m-%d')}"
    time_label = f"{local_start.strftime('%H:%M')} - {local_end.strftime('%H:%M')} {tz_label}"
    return date_label, time_label
