import {
  Calendar as CalendarIcon,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Plus,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { calendarApi } from "../../services/calendarApi";
import type { CalendarItem } from "../../types/api";
import { EventFormModal } from "../events/EventFormModal";
import { TaskFormModal } from "../tasks/TaskFormModal";

type CalendarView = "month" | "week" | "list";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseDateParam(raw: string | null): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date: Date): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    23,
    59,
    59,
    999
  );
}

function addDays(date: Date, delta: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + delta);
  return copy;
}

function formatTimeLabel(iso: string, timezone?: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return dt.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      ...(timezone && timezone !== "UTC" ? { timeZone: timezone } : {}),
    });
  } catch {
    return dt.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  }
}

export function CalendarPage() {
  const { activeWorkspace } = useWorkspace();
  const {
    canCreateTasks,
    canCreateEvents,
    canWriteResources,
  } = usePermissions();
  const canCreateResources = canCreateTasks || canCreateEvents;
  const [searchParams] = useSearchParams();

  const initialDate = useMemo(
    () => parseDateParam(searchParams.get("date")) ?? new Date(),
    [searchParams]
  );

  const [view, setView] = useState<CalendarView>("month");
  const [cursorDate, setCursorDate] = useState<Date>(initialDate);
  const [selectedKey, setSelectedKey] = useState<string>(() =>
    toDateKey(initialDate)
  );

  const [items, setItems] = useState<CalendarItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [createEventOpen, setCreateEventOpen] = useState(false);

  useEffect(() => {
    const paramDate = parseDateParam(searchParams.get("date"));
    if (paramDate) {
      setCursorDate(paramDate);
      setSelectedKey(toDateKey(paramDate));
    }
  }, [searchParams]);

  const { gridDays, rangeStart, rangeEnd, headingLabel } = useMemo(() => {
    if (view === "week") {
      const weekStart = startOfDay(
        addDays(cursorDate, -cursorDate.getDay())
      );
      const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
      const weekEnd = endOfDay(days[6]);
      const label = `${days[0].toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })} – ${days[6].toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })}`;
      return {
        gridDays: days,
        rangeStart: weekStart,
        rangeEnd: weekEnd,
        headingLabel: label,
      };
    }

    const monthStart = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      1
    );
    const monthEnd = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth() + 1,
      0
    );
    const label = monthStart.toLocaleDateString(undefined, {
      month: "long",
      year: "numeric",
    });

    if (view === "list") {
      return {
        gridDays: [],
        rangeStart: startOfDay(monthStart),
        rangeEnd: endOfDay(monthEnd),
        headingLabel: label,
      };
    }

    const gridStart = addDays(monthStart, -monthStart.getDay());
    const gridEnd = addDays(monthEnd, 6 - monthEnd.getDay());
    const days: Date[] = [];
    for (
      let d = new Date(gridStart);
      d <= gridEnd;
      d = addDays(d, 1)
    ) {
      days.push(new Date(d));
    }
    return {
      gridDays: days,
      rangeStart: startOfDay(gridStart),
      rangeEnd: endOfDay(gridEnd),
      headingLabel: label,
    };
  }, [view, cursorDate]);

  const loadCalendar = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const response = await calendarApi.list({
        workspace_id: activeWorkspace.id,
        from: rangeStart.toISOString(),
        to: rangeEnd.toISOString(),
      });
      setItems(response.items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load calendar items."
      );
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, rangeStart, rangeEnd]);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  const itemsByDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items) {
      const start = new Date(item.starts_at);
      if (Number.isNaN(start.getTime())) continue;
      const key = toDateKey(start);
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [items]);

  const handlePrev = () => {
    setCursorDate((prev) =>
      view === "week"
        ? addDays(prev, -7)
        : new Date(prev.getFullYear(), prev.getMonth() - 1, 1)
    );
  };

  const handleNext = () => {
    setCursorDate((prev) =>
      view === "week"
        ? addDays(prev, 7)
        : new Date(prev.getFullYear(), prev.getMonth() + 1, 1)
    );
  };

  const handleToday = () => {
    const now = new Date();
    setCursorDate(now);
    setSelectedKey(toDateKey(now));
  };

  const todayKey = toDateKey(new Date());
  const selectedDayItems = itemsByDay.get(selectedKey) ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Calendar</h1>
          <p className="page-description">
            View dated tasks and scheduled events together in{" "}
            <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>

        {canCreateResources && (
          <div className="page-header-actions">
            {canCreateEvents && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setCreateEventOpen(true)}
                disabled={!activeWorkspace}
              >
                <Plus size={15} aria-hidden="true" />
                <span>New Event</span>
              </button>
            )}
            {canCreateTasks && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setCreateTaskOpen(true)}
                disabled={!activeWorkspace}
              >
                <Plus size={15} aria-hidden="true" />
                <span>New Task</span>
              </button>
            )}
          </div>
        )}
      </div>

      <div className="card calendar-toolbar">
        <div className="calendar-nav-group">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handlePrev}
            aria-label="Previous"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleToday}
          >
            Today
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleNext}
            aria-label="Next"
          >
            <ChevronRight size={16} />
          </button>
          <strong className="calendar-heading">{headingLabel}</strong>
        </div>

        <div className="calendar-view-toggle" role="group" aria-label="Calendar view">
          {(["month", "week", "list"] as CalendarView[]).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={view === mode}
              className={`btn btn-sm ${
                view === mode ? "btn-primary" : "btn-secondary"
              }`}
              onClick={() => setView(mode)}
            >
              {mode[0].toUpperCase() + mode.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <ErrorAlert message={error} onRetry={() => void loadCalendar()} />
      )}
      {!canWriteResources && activeWorkspace && <ReadOnlyNotice />}

      {loading ? (
        <LoadingState label="Loading calendar..." />
      ) : view === "list" ? (
        items.length === 0 ? (
          <EmptyState
            icon={<CalendarIcon size={28} color="var(--primary)" />}
            title="Nothing scheduled in this period"
            description="Add a task with a due date or schedule an event to see it on the calendar."
            action={
              canCreateResources ? (
                <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                  {canCreateEvents && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setCreateEventOpen(true)}
                    >
                      New Event
                    </button>
                  )}
                  {canCreateTasks && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setCreateTaskOpen(true)}
                    >
                      New Task
                    </button>
                  )}
                </div>
              ) : undefined
            }
          />
        ) : (
          <div className="card">
            <ul className="deadline-list">
              {items.map((item) => (
                <li
                  key={`${item.item_type}-${item.id}`}
                  className="deadline-item"
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span
                        className={`badge ${
                          item.item_type === "task"
                            ? "cal-badge-task"
                            : "cal-badge-event"
                        }`}
                      >
                        {item.item_type === "task" ? (
                          <CheckSquare size={12} />
                        ) : (
                          <Sparkles size={12} />
                        )}
                        <span style={{ marginLeft: 4 }}>
                          {item.item_type === "task" ? "Task" : "Event"}
                        </span>
                      </span>
                      <Link
                        to={
                          item.item_type === "task"
                            ? `/app/tasks/${item.id}`
                            : `/app/events/${item.id}`
                        }
                        className="task-title-link"
                      >
                        {item.title}
                      </Link>
                    </div>
                    <div className="text-muted-sm" style={{ marginTop: 4 }}>
                      {new Date(item.starts_at).toLocaleDateString()} ·{" "}
                      {formatTimeLabel(item.starts_at, item.timezone)} (
                      {item.timezone})
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : (
        <div className="calendar-layout">
          <div className="card calendar-grid-card">
            <div className="calendar-weekdays">
              {WEEKDAYS.map((day) => (
                <div key={day} className="calendar-weekday">
                  {day}
                </div>
              ))}
            </div>
            <div className="calendar-grid">
              {gridDays.map((day) => {
                const key = toDateKey(day);
                const dayItems = itemsByDay.get(key) ?? [];
                const isOtherMonth =
                  view === "month" && day.getMonth() !== cursorDate.getMonth();
                const isSelected = key === selectedKey;
                const isToday = key === todayKey;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`calendar-cell ${
                      isOtherMonth ? "other-month" : ""
                    } ${isSelected ? "selected" : ""} ${
                      isToday ? "today" : ""
                    }`}
                    onClick={() => setSelectedKey(key)}
                    aria-label={`Select ${key}`}
                    aria-pressed={isSelected}
                  >
                    <span className="calendar-day-num">{day.getDate()}</span>
                    <div className="calendar-cell-items">
                      {dayItems.slice(0, 3).map((item) => (
                        <span
                          key={`${item.item_type}-${item.id}`}
                          title={item.title}
                          className={`calendar-pill ${
                            item.item_type === "task"
                              ? "cal-badge-task"
                              : "cal-badge-event"
                          }`}
                        >
                          {item.item_type === "task" ? (
                            <CheckSquare size={11} />
                          ) : (
                            <Sparkles size={11} />
                          )}
                          <span className="calendar-pill-title">
                            {item.title}
                          </span>
                        </span>
                      ))}
                      {dayItems.length > 3 && (
                        <span className="text-muted-sm">
                          +{dayItems.length - 3} more
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="card calendar-day-panel">
            <div className="section-header-row">
              <h2 className="section-heading" style={{ margin: 0 }}>
                {new Date(`${selectedKey}T00:00:00`).toLocaleDateString(
                  undefined,
                  {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  }
                )}
              </h2>
              {canCreateResources && (
                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  {canCreateTasks && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setCreateTaskOpen(true)}
                    >
                      + Task
                    </button>
                  )}
                  {canCreateEvents && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setCreateEventOpen(true)}
                    >
                      + Event
                    </button>
                  )}
                </div>
              )}
            </div>

            {selectedDayItems.length === 0 ? (
              <div className="calendar-empty-day">
                <CalendarIcon size={22} color="var(--primary)" aria-hidden="true" />
                <p>
                  No tasks or events on this date. Use + Task or + Event to add
                  one.
                </p>
              </div>
            ) : (
              <ul className="deadline-list">
                {selectedDayItems.map((item) => (
                  <li
                    key={`${item.item_type}-${item.id}`}
                    className="deadline-item"
                  >
                    <div>
                      <div
                        style={{ display: "flex", alignItems: "center", gap: 6 }}
                      >
                        <span
                          className={`badge ${
                            item.item_type === "task"
                              ? "cal-badge-task"
                              : "cal-badge-event"
                          }`}
                        >
                          {item.item_type === "task" ? (
                            <CheckSquare size={11} />
                          ) : (
                            <Sparkles size={11} />
                          )}
                          <span style={{ marginLeft: 4 }}>
                            {item.item_type === "task" ? "Task" : "Event"}
                          </span>
                        </span>
                        <Link
                          to={
                            item.item_type === "task"
                              ? `/app/tasks/${item.id}`
                              : `/app/events/${item.id}`
                          }
                          className="task-title-link"
                        >
                          {item.title}
                        </Link>
                      </div>
                      <div className="text-muted-sm" style={{ marginTop: 4 }}>
                        {formatTimeLabel(item.starts_at, item.timezone)} (
                        {item.timezone})
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {activeWorkspace && canCreateTasks && (
        <TaskFormModal
          isOpen={createTaskOpen}
          workspaceId={activeWorkspace.id}
          defaultDueDate={selectedKey}
          onClose={() => setCreateTaskOpen(false)}
          onSaved={() => {
            void loadCalendar();
          }}
        />
      )}
      {activeWorkspace && canCreateEvents && (
        <EventFormModal
          isOpen={createEventOpen}
          workspaceId={activeWorkspace.id}
          defaultDate={selectedKey}
          onClose={() => setCreateEventOpen(false)}
          onSaved={() => {
            void loadCalendar();
          }}
        />
      )}
    </div>
  );
}
