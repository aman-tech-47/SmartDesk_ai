import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useWorkspace } from "../../app/WorkspaceContext";
import { ApiError } from "../../services/apiClient";

export function SettingsPage() {
  const { activeWorkspace, updateActiveWorkspace } = useWorkspace();
  const [name, setName] = useState(activeWorkspace?.name || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    setName(activeWorkspace?.name || "");
    setError(null);
    setSuccess(null);
  }, [activeWorkspace?.id, activeWorkspace?.name]);

  const canEdit =
    activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";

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

      <div className="card" style={{ maxWidth: 560 }}>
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
    </div>
  );
}
