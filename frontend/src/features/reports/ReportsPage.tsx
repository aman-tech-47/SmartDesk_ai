import { BarChart3, Download, FolderKanban, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { reportApi } from "../../services/reportApi";
import { workspaceApi } from "../../services/workspaceApi";
import type { ReportSummary, WorkspaceMember } from "../../types/api";
import { formatEventDateTime } from "../events/EventHelpers";
import { ProjectStatusBadge } from "../projects/ProjectBadges";

function daysAgoInput(days: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() - days);
  return dt.toISOString().slice(0, 10);
}

export function ReportsPage() {
  const { activeWorkspace } = useWorkspace();

  const [memberId, setMemberId] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMembers = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      setMembers(await workspaceApi.listMembers(activeWorkspace.id));
    } catch {
      setMembers([]);
    }
  }, [activeWorkspace]);

  const loadReport = useCallback(async () => {
    if (!activeWorkspace) return;
    if (fromDate && toDate && toDate < fromDate) {
      setError("End date cannot be before start date.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await reportApi.getSummary({
        workspace_id: activeWorkspace.id,
        member_id: memberId || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      });
      setSummary(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load reports."
      );
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, memberId, fromDate, toDate]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleExportCsv = async () => {
    if (!activeWorkspace) return;
    setExporting(true);
    setError(null);
    try {
      const csvText = await reportApi.exportCsv({
        workspace_id: activeWorkspace.id,
        member_id: memberId || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      });
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", "zuno-report.csv");
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not export CSV report."
      );
    } finally {
      setExporting(false);
    }
  };

  const applyPreset = (preset: string) => {
    const today = new Date().toISOString().slice(0, 10);
    if (preset === "7d") {
      setFromDate(daysAgoInput(7));
      setToDate(today);
    } else if (preset === "30d") {
      setFromDate(daysAgoInput(30));
      setToDate(today);
    } else {
      setFromDate("");
      setToDate("");
    }
  };

  const hasFilters = Boolean(memberId || fromDate || toDate);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Reports</h1>
          <p className="page-description">
            Task completion, overdue work, project progress, and upcoming events
            in <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>

        <div className="page-header-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!activeWorkspace || exporting}
            onClick={() => void handleExportCsv()}
          >
            <Download size={16} aria-hidden="true" />
            <span>{exporting ? "Exporting..." : "Export CSV"}</span>
          </button>
        </div>
      </div>

      <div className="card filters-card">
        <div className="filters-grid">
          <div className="filter-selects filter-selects--reports">
            <select
              className="form-input"
              aria-label="Date range preset"
              defaultValue=""
              onChange={(e) => applyPreset(e.target.value)}
            >
              <option value="">Custom / All time</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
            </select>

            <input
              type="date"
              className="form-input"
              aria-label="Report from date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />

            <input
              type="date"
              className="form-input"
              aria-label="Report to date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />

            <select
              className="form-input"
              aria-label="Filter report by member"
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
            >
              <option value="">All workspace members</option>
              {members.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {member.full_name}
                </option>
              ))}
            </select>
          </div>

          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm filter-clear"
              onClick={() => {
                setMemberId("");
                setFromDate("");
                setToDate("");
              }}
            >
              Clear Filters
            </button>
          )}
        </div>
      </div>

      {error && (
        <ErrorAlert message={error} onRetry={() => void loadReport()} />
      )}

      {loading ? (
        <LoadingState label="Generating report..." />
      ) : summary ? (
        <>
          <div className="card report-hero" style={{ marginBottom: 18 }}>
            <div className="report-summary-header">
              <div className="section-title-wrap">
                <span className="section-icon" aria-hidden="true">
                  <BarChart3 size={16} />
                </span>
                <h2 className="section-heading" style={{ margin: 0 }}>
                  Task Completion Summary
                </h2>
              </div>
              <span className="text-muted-sm">
                {summary.task_summary.completed} of {summary.task_summary.total}{" "}
                completed
              </span>
            </div>

            <div>
              <ProgressBar
                percent={summary.task_summary.completion_rate}
                label="Completion Rate"
              />
            </div>

            <div className="report-stats">
              <div className="stat-tile">
                <div className="stat-label">Total Tasks</div>
                <div className="stat-value">{summary.task_summary.total}</div>
              </div>
              <div className="stat-tile">
                <div className="stat-label">To Do</div>
                <div className="stat-value">{summary.task_summary.todo}</div>
              </div>
              <div className="stat-tile">
                <div className="stat-label">In Progress</div>
                <div className="stat-value">
                  {summary.task_summary.in_progress}
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-label">Completed</div>
                <div className="stat-value">
                  {summary.task_summary.completed}
                </div>
              </div>
              <div className="stat-tile">
                <div className="stat-label">Overdue</div>
                <div
                  className={`stat-value ${
                    summary.task_summary.overdue > 0 ? "text-danger" : ""
                  }`}
                >
                  {summary.task_summary.overdue}
                </div>
              </div>
            </div>
          </div>

          <div className="two-col-grid">
            <div className="card">
              <div className="section-header-row">
                <div className="section-title-wrap">
                  <span className="section-icon" aria-hidden="true">
                    <FolderKanban size={16} />
                  </span>
                  <h2 className="section-heading" style={{ margin: 0 }}>
                    Project Progress
                  </h2>
                </div>
                <Link
                  to="/app/projects"
                  className="text-link"
                  style={{ fontSize: "0.84rem" }}
                >
                  All Projects
                </Link>
              </div>

              {summary.projects.length === 0 ? (
                <EmptyState
                  title="No projects in scope"
                  description="Projects matching the active filter will show progress here."
                />
              ) : (
                <div className="grouped-task-list">
                  {summary.projects.map((project) => (
                    <Link
                      key={project.id}
                      to={`/app/projects/${project.id}`}
                      className="card stat-card-link project-mini-card"
                      style={{ padding: 14 }}
                    >
                      <div
                        className="entity-card-top"
                        style={{ marginBottom: 8 }}
                      >
                        <strong className="task-title-link">
                          {project.name}
                        </strong>
                        <ProjectStatusBadge status={project.status} />
                      </div>
                      <ProgressBar
                        percent={project.progress_percent}
                        label={`${project.completed_tasks}/${project.total_tasks} tasks`}
                      />
                    </Link>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <div className="section-header-row">
                <div className="section-title-wrap">
                  <span className="section-icon" aria-hidden="true">
                    <Sparkles size={16} />
                  </span>
                  <h2 className="section-heading" style={{ margin: 0 }}>
                    Upcoming Events
                  </h2>
                </div>
                <Link
                  to="/app/events"
                  className="text-link"
                  style={{ fontSize: "0.84rem" }}
                >
                  All Events
                </Link>
              </div>

              {summary.upcoming_events.length === 0 ? (
                <EmptyState
                  title="No upcoming events"
                  description="Scheduled events in the selected period will appear here."
                />
              ) : (
                <ul className="deadline-list">
                  {summary.upcoming_events.map((ev) => (
                    <li key={ev.id} className="deadline-item">
                      <div className="deadline-main">
                        <div className="deadline-title-row">
                          <Link
                            to={`/app/events/${ev.id}`}
                            className="task-title-link"
                          >
                            {ev.title}
                          </Link>
                        </div>
                        <div className="deadline-meta">
                          {formatEventDateTime(ev.starts_at, ev.timezone)} (
                          {ev.timezone})
                        </div>
                      </div>
                      <div className="deadline-badges">
                        <span className="badge badge-status-in_progress">
                          {ev.readiness_percent}% ready
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
