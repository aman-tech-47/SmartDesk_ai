import {
  Archive,
  CalendarDays,
  FolderKanban,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { usePermissionErrorHandler, usePermissions } from "../../app/permissions";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ReadOnlyNotice } from "../../components/ui/PermissionNotice";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { projectApi } from "../../services/projectApi";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  Project,
  ProjectListResponse,
  ProjectStatus,
  WorkspaceMember,
} from "../../types/api";
import {
  formatDateOnly,
  PROJECT_STATUS_OPTIONS,
  ProjectStatusBadge,
} from "./ProjectBadges";
import { ProjectFormModal } from "./ProjectFormModal";

const PAGE_SIZE = 9;

export function ProjectsPage() {
  const { activeWorkspace } = useWorkspace();
  const {
    isOwner,
    canCreateProjects,
    canEditProjectDetails,
    canManageProjectMembers,
    canArchiveProjects,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | "">("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<ProjectListResponse | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"full" | "manage">("full");
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const statusOptions = PROJECT_STATUS_OPTIONS.filter(
    (opt) => opt.value !== "archived" || isOwner
  );

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      if (canCreateProjects) {
        setEditingProject(null);
        setModalMode("full");
        setModalOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete("new");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, canCreateProjects]);

  useEffect(() => {
    if (!isOwner && statusFilter === "archived") {
      setStatusFilter("");
      setPage(1);
    }
  }, [isOwner, statusFilter]);

  const loadMembers = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      setMembers(await workspaceApi.listMembers(activeWorkspace.id));
    } catch {
      setMembers([]);
    }
  }, [activeWorkspace]);

  const loadProjects = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const response = await projectApi.list({
        workspace_id: activeWorkspace.id,
        search,
        status: statusFilter,
        page,
        page_size: PAGE_SIZE,
      });
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load projects.");
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, search, statusFilter, page]);

  useEffect(() => {
    setPage(1);
  }, [activeWorkspace?.id]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const handleArchive = async (project: Project) => {
    if (!canArchiveProjects) return;
    if (
      !window.confirm(
        `Archive project "${project.name}"? Its tasks will be archived and only the owner can see or restore them.`
      )
    ) {
      return;
    }
    setBusyId(project.id);
    setError(null);
    setFeedback(null);
    try {
      await projectApi.archive(project.id);
      setFeedback(`Archived project "${project.name}".`);
      await loadProjects();
    } catch (err) {
      setError(permissionError(err, "Could not archive project."));
    } finally {
      setBusyId(null);
    }
  };

  const handleRestore = async (project: Project) => {
    if (!canArchiveProjects) return;
    setBusyId(project.id);
    setError(null);
    setFeedback(null);
    try {
      await projectApi.restore(project.id);
      setFeedback(`Restored project "${project.name}".`);
      await loadProjects();
    } catch (err) {
      setError(permissionError(err, "Could not restore project."));
    } finally {
      setBusyId(null);
    }
  };

  const hasFilters = Boolean(search.trim() || statusFilter);
  const projects = data?.items ?? [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Projects</h1>
          <p className="page-description">
            Group related tasks under shared goals in{" "}
            <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>
        <div className="page-header-actions">
          {data && (
            <span className="text-muted-sm">
              {data.total} project{data.total === 1 ? "" : "s"}
            </span>
          )}
          {canCreateProjects && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setEditingProject(null);
                setModalMode("full");
                setModalOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>New Project</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="alert alert-success" role="status">
          <span>{feedback}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setFeedback(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <ErrorAlert message={error} onRetry={() => void loadProjects()} />
      )}
      {!canEditProjectDetails && !canManageProjectMembers && activeWorkspace && (
        <ReadOnlyNotice />
      )}

      <div className="card filters-card">
        <div className="filters-grid">
          <div className="filter-search-wrap">
            <Search size={15} className="search-icon" aria-hidden="true" />
            <input
              type="search"
              className="form-input filter-search-input"
              placeholder="Search projects by name..."
              aria-label="Search projects"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="filter-selects">
            <select
              className="form-input"
              aria-label="Filter projects by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as ProjectStatus | "");
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {statusOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {hasFilters && (
            <button
              type="button"
              className="btn btn-secondary btn-sm filter-clear"
              onClick={() => {
                setSearch("");
                setStatusFilter("");
                setPage(1);
              }}
            >
              Clear Filters
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading projects..." />
      ) : projects.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={<FolderKanban size={28} color="var(--primary)" />}
            title="No matching projects"
            description="No projects match your current search or status filter."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("");
                  setPage(1);
                }}
              >
                Clear Filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={<FolderKanban size={28} color="var(--primary)" />}
            title="No projects yet"
            description="Create a project to organize related tasks, deadlines, and participating team members."
            action={
              canCreateProjects ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setEditingProject(null);
                    setModalMode("full");
                    setModalOpen(true);
                  }}
                >
                  Create Project
                </button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <div className="entity-cards-grid">
            {projects.map((project) => {
              const isBusy = busyId === project.id;
              return (
                <article
                  key={project.id}
                  className={`card entity-card project-card project-card-${project.status}`}
                >
                  <div className="entity-card-top">
                    <Link
                      to={`/app/projects/${project.id}`}
                      className="entity-card-title"
                    >
                      {project.name}
                    </Link>
                    {project.is_archived ? (
                      <span className="badge badge-status-todo">Archived</span>
                    ) : (
                      <ProjectStatusBadge status={project.status} />
                    )}
                  </div>

                  <p className="entity-card-desc">
                    {project.description || "No summary provided."}
                  </p>

                  <ProgressBar
                    percent={project.progress_percent}
                    label={`${project.completed_tasks}/${project.total_tasks} tasks`}
                  />

                  <div className="entity-card-meta">
                    <span>
                      {project.members.length > 0 && (
                        <span className="avatar-stack" aria-hidden="true">
                          {project.members.slice(0, 3).map((member) => (
                            <span
                              key={member.user_id}
                              className="avatar-initial"
                              title={member.full_name}
                            >
                              {member.full_name
                                .trim()
                                .charAt(0)
                                .toUpperCase()}
                            </span>
                          ))}
                          {project.member_count > 3 && (
                            <span className="avatar-stack-more">
                              +{project.member_count - 3}
                            </span>
                          )}
                        </span>
                      )}
                      <Users size={14} aria-hidden="true" />{" "}
                      {project.member_count} member
                      {project.member_count === 1 ? "" : "s"}
                    </span>
                    <span>
                      <CalendarDays size={14} aria-hidden="true" /> Due:{" "}
                      {project.due_date
                        ? formatDateOnly(project.due_date)
                        : "No deadline"}
                    </span>
                  </div>

                  <div className="entity-card-actions">
                    <Link
                      to={`/app/projects/${project.id}`}
                      className="btn btn-secondary btn-sm"
                    >
                      Open
                    </Link>
                    <div style={{ display: "flex", gap: 4 }}>
                      {canEditProjectDetails && !project.is_archived && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm row-action-btn"
                          aria-label={`Edit ${project.name}`}
                          title="Edit project"
                          onClick={() => {
                            setEditingProject(project);
                            setModalMode("full");
                            setModalOpen(true);
                          }}
                          disabled={isBusy}
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                      {canManageProjectMembers &&
                        !canEditProjectDetails &&
                        !project.is_archived && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm row-action-btn"
                            aria-label={`Manage members for ${project.name}`}
                            title="Manage project"
                            onClick={() => {
                              setEditingProject(project);
                              setModalMode("manage");
                              setModalOpen(true);
                            }}
                            disabled={isBusy}
                          >
                            <Users size={15} />
                          </button>
                        )}
                      {canArchiveProjects && !project.is_archived && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm row-action-btn"
                          aria-label={`Archive ${project.name}`}
                          title="Archive project"
                          onClick={() => void handleArchive(project)}
                          disabled={isBusy}
                        >
                          <Archive size={15} />
                        </button>
                      )}
                      {canArchiveProjects && project.is_archived && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm row-action-btn"
                          aria-label={`Restore ${project.name}`}
                          title="Restore project"
                          onClick={() => void handleRestore(project)}
                          disabled={isBusy}
                        >
                          <RotateCcw size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {data && data.total_pages > 1 && (
            <div className="pagination-bar">
              <span className="text-muted-sm">
                Showing page {data.page} of {data.total_pages} ({data.total}{" "}
                total)
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page >= data.total_pages}
                  onClick={() =>
                    setPage((p) => Math.min(data.total_pages, p + 1))
                  }
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {activeWorkspace && (
        <ProjectFormModal
          isOpen={modalOpen}
          workspaceId={activeWorkspace.id}
          project={editingProject}
          members={members}
          mode={modalMode}
          onClose={() => {
            setModalOpen(false);
            setEditingProject(null);
            setModalMode("full");
          }}
          onSaved={(saved, mode) => {
            setFeedback(
              mode === "create"
                ? `Created project "${saved.name}".`
                : `Updated project "${saved.name}".`
            );
            void loadProjects();
          }}
        />
      )}
    </div>
  );
}
