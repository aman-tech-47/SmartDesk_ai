import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { authApi } from "../../services/authApi";
import type { EmailPreferences } from "../../types/api";

export function SettingsPage() {
  const { activeWorkspace, updateActiveWorkspace, deleteActiveWorkspace } =
    useWorkspace();
  const navigate = useNavigate();

  const [name, setName] = useState(activeWorkspace?.name || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<EmailPreferences | null>(null);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [prefsSuccess, setPrefsSuccess] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setName(activeWorkspace?.name || "");
    setError(null);
    setSuccess(null);
  }, [activeWorkspace?.id, activeWorkspace?.name]);

  useEffect(() => {
    let active = true;
    if (typeof authApi.getEmailPreferences !== "function") {
      setPrefsLoading(false);
      return;
    }
    authApi
      .getEmailPreferences()
      .then((data) => {
        if (active) setPrefs(data);
      })
      .catch((err) => {
        if (active) {
          setPrefsError(
            err instanceof ApiError
              ? err.message
              : "Could not load email preferences."
          );
        }
      })
      .finally(() => {
        if (active) setPrefsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSavePreferences = async (e: FormEvent) => {
    e.preventDefault();
    if (!prefs) return;
    setPrefsError(null);
    setPrefsSuccess(null);
    setPrefsSaving(true);
    try {
      const updated = await authApi.updateEmailPreferences(prefs);
      setPrefs(updated);
      setPrefsSuccess("Email notification preferences saved.");
    } catch (err) {
      setPrefsError(
        err instanceof ApiError
          ? err.message
          : "Unable to save email preferences."
      );
    } finally {
      setPrefsSaving(false);
    }
  };

  const canEdit =
    activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";
  const isOwner = activeWorkspace?.role === "owner";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!name.trim()) {
      setError("Workspace name cannot be empty.");
      return;
    }

    setSaving(true);
    try {
      await updateActiveWorkspace(name.trim());
      setSuccess("Workspace settings saved.");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to save workspace settings."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    setDeleteError(null);

    if (confirmName.trim() !== activeWorkspace.name) {
      setDeleteError(
        `Please type "${activeWorkspace.name}" exactly to confirm deletion.`
      );
      return;
    }

    setDeleting(true);
    try {
      await deleteActiveWorkspace();
      setDeleteOpen(false);
      navigate("/app/dashboard", { replace: true });
    } catch (err) {
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : "Could not delete this workspace."
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-description">
            Manage preferences for <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>
        <Link to="/app/team" className="btn btn-secondary">
          Members &amp; Roles
        </Link>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 560 }}>
        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>Workspace Settings</h2>

          {!canEdit && (
            <div className="alert alert-info" role="status">
              <span>
                Only workspace owners or admins can edit workspace settings.
              </span>
            </div>
          )}
          {error && (
            <div className="alert alert-error" role="alert">
              <span>{error}</span>
            </div>
          )}
          {success && (
            <div className="alert alert-success" role="status">
              <span>{success}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            <div className="form-group">
              <label htmlFor="settings-workspace-name" className="form-label">
                Workspace Name
              </label>
              <input
                id="settings-workspace-name"
                type="text"
                className="form-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={!canEdit}
                required
              />
            </div>

            {canEdit && (
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? "Saving..." : "Save Settings"}
              </button>
            )}
          </form>
        </div>

        <div className="card">
          <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>
            Email Notifications
          </h2>
          <p className="text-muted-sm" style={{ marginTop: 0 }}>
            Choose which activity emails you want to receive. Security emails
            (account verification, password resets, and password changes) remain
            enabled.
          </p>

          {prefsError && <ErrorAlert message={prefsError} />}
          {prefsSuccess && (
            <div className="alert alert-success" role="status">
              <span>{prefsSuccess}</span>
            </div>
          )}

          {prefsLoading ? (
            <p className="text-muted-sm">Loading email preferences...</p>
          ) : prefs ? (
            <form onSubmit={handleSavePreferences}>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  marginBottom: 16,
                }}
              >
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={prefs.workspace_emails}
                    onChange={(e) =>
                      setPrefs((prev) =>
                        prev
                          ? { ...prev, workspace_emails: e.target.checked }
                          : prev
                      )
                    }
                  />
                  <span>Workspace invitations and membership updates</span>
                </label>
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={prefs.task_emails}
                    onChange={(e) =>
                      setPrefs((prev) =>
                        prev ? { ...prev, task_emails: e.target.checked } : prev
                      )
                    }
                  />
                  <span>Task assignments, reminders, overdue alerts, and completion</span>
                </label>
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={prefs.project_emails}
                    onChange={(e) =>
                      setPrefs((prev) =>
                        prev
                          ? { ...prev, project_emails: e.target.checked }
                          : prev
                      )
                    }
                  />
                  <span>Project assignments, updates, deadlines, and completion</span>
                </label>
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    type="checkbox"
                    checked={prefs.calendar_emails}
                    onChange={(e) =>
                      setPrefs((prev) =>
                        prev
                          ? { ...prev, calendar_emails: e.target.checked }
                          : prev
                      )
                    }
                  />
                  <span>Event invitations, updates, reminders, and cancellations</span>
                </label>
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={prefsSaving}
              >
                {prefsSaving ? "Saving..." : "Save Email Preferences"}
              </button>
            </form>
          ) : null}
        </div>

        {isOwner && activeWorkspace && (
          <div className="card danger-zone-card">
            <h2 style={{ marginTop: 0, fontSize: "1.08rem", color: "var(--danger)" }}>
              Danger Zone
            </h2>
            <p className="text-muted-sm" style={{ marginTop: 0 }}>
              Deleting <strong>{activeWorkspace.name}</strong> permanently
              removes all tasks, projects, events, notes, and memberships in
              this workspace. This action cannot be undone.
            </p>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                setConfirmName("");
                setDeleteError(null);
                setDeleteOpen(true);
              }}
            >
              Delete Workspace
            </button>
          </div>
        )}
      </div>

      {activeWorkspace && (
        <Modal
          title="Delete Workspace"
          isOpen={deleteOpen}
          isDirty={confirmName.length > 0}
          onClose={() => setDeleteOpen(false)}
        >
          {deleteError && <ErrorAlert message={deleteError} />}
          <p style={{ marginTop: 0, fontSize: "0.92rem", lineHeight: 1.5 }}>
            All tasks, projects, events, notes, and invitations inside{" "}
            <strong>{activeWorkspace.name}</strong> will be permanently deleted.
          </p>
          <form onSubmit={handleDeleteWorkspace} noValidate>
            <div className="form-group">
              <label htmlFor="confirm-delete-ws" className="form-label">
                Type <strong>{activeWorkspace.name}</strong> to confirm
              </label>
              <input
                id="confirm-delete-ws"
                type="text"
                className="form-input"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={activeWorkspace.name}
                required
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDeleteOpen(false)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-danger"
                disabled={deleting}
              >
                {deleting ? "Deleting..." : "Permanently Delete"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
