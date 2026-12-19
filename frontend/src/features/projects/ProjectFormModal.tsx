import { useEffect, useState, type FormEvent } from "react";
import { usePermissions } from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { projectApi } from "../../services/projectApi";
import { workspaceApi } from "../../services/workspaceApi";
import type { Project, ProjectStatus, WorkspaceMember } from "../../types/api";
import { PROJECT_STATUS_OPTIONS } from "./ProjectBadges";

interface ProjectFormModalProps {
  isOpen: boolean;
  workspaceId: string;
  project?: Project | null;
  members?: WorkspaceMember[];
  mode?: "full" | "manage";
  onClose: () => void;
  onSaved: (project: Project, mode: "create" | "edit") => void;
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((id) => setB.has(id));
}

export function ProjectFormModal({
  isOpen,
  workspaceId,
  project = null,
  members: providedMembers,
  mode = "full",
  onClose,
  onSaved,
}: ProjectFormModalProps) {
  const isEdit = Boolean(project);
  const isManage = isEdit && mode === "manage";
  const {
    canCreateProjects,
    canEditProjectDetails,
    canManageProjectMembers,
  } = usePermissions();
  const canSave = isEdit
    ? isManage
      ? canManageProjectMembers
      : canEditProjectDetails
    : canCreateProjects;
  const statusOptions = PROJECT_STATUS_OPTIONS.filter(
    (opt) => opt.value !== "archived"
  );

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<ProjectStatus>("active");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);

  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>(
    providedMembers ?? []
  );
  const [nameError, setNameError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const initialMemberIds = project
    ? project.members.map((m) => m.user_id)
    : [];

  useEffect(() => {
    if (!isOpen) return;
    setName(project?.name ?? "");
    setDescription(project?.description ?? "");
    setStatus(project?.status ?? "active");
    setStartDate(project?.start_date ?? "");
    setDueDate(project?.due_date ?? "");
    setSelectedMemberIds(project ? project.members.map((m) => m.user_id) : []);
    setNameError(null);
    setDateError(null);
    setSubmitError(null);
  }, [isOpen, project]);

  useEffect(() => {
    if (providedMembers) {
      setWorkspaceMembers(providedMembers);
      return;
    }
    if (!isOpen || !workspaceId) return;
    let cancelled = false;
    workspaceApi
      .listMembers(workspaceId)
      .then((list) => {
        if (!cancelled) setWorkspaceMembers(list);
      })
      .catch(() => {
        if (!cancelled) setWorkspaceMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, providedMembers]);

  const isDirty = isManage
    ? status !== (project?.status ?? "active") ||
      !sameIdSet(selectedMemberIds, initialMemberIds)
    : name !== (project?.name ?? "") ||
      description !== (project?.description ?? "") ||
      status !== (project?.status ?? "active") ||
      startDate !== (project?.start_date ?? "") ||
      dueDate !== (project?.due_date ?? "") ||
      !sameIdSet(selectedMemberIds, initialMemberIds);

  const toggleMember = (userId: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  };

  const handleCancel = () => {
    if (isDirty && !window.confirm("Discard unsaved changes?")) {
      return;
    }
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setNameError(null);
    setDateError(null);
    setSubmitError(null);
    if (!canSave) {
      setSubmitError("You do not have permission to save projects in this workspace.");
      return;
    }

    const cleanedName = name.trim();
    if (!isManage && !cleanedName) {
      setNameError("Project name is required.");
      return;
    }
    if (!isManage && startDate && dueDate && dueDate < startDate) {
      setDateError("Due date cannot be before start date.");
      return;
    }

    setSubmitting(true);
    try {
      const cleanedDescription = description.trim() || null;
      if (project) {
        const updated = await projectApi.update(
          project.id,
          isManage
            ? {
                status,
                member_ids: selectedMemberIds,
              }
            : {
                name: cleanedName,
                description: cleanedDescription,
                status,
                start_date: startDate || null,
                due_date: dueDate || null,
                member_ids: selectedMemberIds,
              }
        );
        onSaved(updated, "edit");
      } else {
        const created = await projectApi.create({
          workspace_id: workspaceId,
          name: cleanedName,
          description: cleanedDescription,
          status,
          start_date: startDate || null,
          due_date: dueDate || null,
          member_ids: selectedMemberIds,
        });
        onSaved(created, "create");
      }
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : "Could not save project."
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen || !canSave) return null;

  return (
    <Modal
      title={
        isManage ? "Manage Project" : isEdit ? "Edit Project" : "Create Project"
      }
      isOpen={isOpen}
      isDirty={isDirty}
      onClose={onClose}
    >
      {submitError && <ErrorAlert message={submitError} />}
      <form onSubmit={handleSubmit} noValidate>
        {!isManage && (
          <>
            <div className="form-group">
              <label htmlFor="project-name-input" className="form-label">
                Project Name <span className="text-danger">*</span>
              </label>
              <input
                id="project-name-input"
                type="text"
                className="form-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Website Redesign"
                maxLength={160}
                required
              />
              {nameError && <span className="field-error">{nameError}</span>}
            </div>

            <div className="form-group">
              <label htmlFor="project-description-input" className="form-label">
                Description
              </label>
              <textarea
                id="project-description-input"
                className="form-input"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe project goals and scope..."
              />
            </div>
          </>
        )}

        <div className="form-group">
          <label htmlFor="project-status-select" className="form-label">
            Status
          </label>
          <select
            id="project-status-select"
            className="form-input"
            value={status}
            onChange={(e) => setStatus(e.target.value as ProjectStatus)}
          >
            {statusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {!isManage && (
          <>
            <div className="form-two-col">
              <div className="form-group">
                <label htmlFor="project-start-input" className="form-label">
                  Start Date
                </label>
                <input
                  id="project-start-input"
                  type="date"
                  className="form-input"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label htmlFor="project-due-input" className="form-label">
                  Due Date
                </label>
                <input
                  id="project-due-input"
                  type="date"
                  className="form-input"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            </div>
            {dateError && (
              <div className="field-error" style={{ marginBottom: 12 }}>
                {dateError}
              </div>
            )}
          </>
        )}

        <div className="form-group">
          <span className="form-label">Members</span>
          {workspaceMembers.length === 0 ? (
            <span className="text-muted-sm">No workspace members loaded.</span>
          ) : (
            <div className="checkbox-list">
              {workspaceMembers.map((member) => (
                <label key={member.user_id} className="checkbox-item">
                  <input
                    type="checkbox"
                    checked={selectedMemberIds.includes(member.user_id)}
                    onChange={() => toggleMember(member.user_id)}
                  />
                  <span>{member.full_name}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleCancel}
            disabled={submitting}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting
              ? isEdit
                ? "Updating..."
                : "Saving..."
              : isEdit
              ? isManage
                ? "Save Changes"
                : "Update Project"
              : "Save Project"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
