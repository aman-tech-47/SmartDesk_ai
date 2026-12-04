import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { ApiError } from "../../services/apiClient";

export function WorkspaceOnboardingPage() {
  const { user, logout } = useAuth();
  const { workspaces, createWorkspace } = useWorkspace();
  const navigate = useNavigate();

  const [name, setName] = useState(
    user ? `${user.full_name.split(" ")[0]}'s Workspace` : ""
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("Workspace name is required.");
      return;
    }

    setSubmitting(true);
    try {
      await createWorkspace(name.trim());
      navigate("/app/dashboard", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to create workspace right now."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="brand-mark">
            <span className="brand-badge">S</span>
            <span>SmartDesk</span>
          </div>
          <h1>Set up your workspace</h1>
          <p>
            Workspaces keep your personal or team tasks, projects, and events
            organized in one place.
          </p>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="workspace-name" className="form-label">
              Workspace Name
            </label>
            <input
              id="workspace-name"
              type="text"
              className="form-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Personal Workspace or Product Team"
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%" }}
            disabled={submitting}
          >
            {submitting ? "Creating Workspace..." : "Create Workspace"}
          </button>
        </form>

        <div className="auth-footer-links">
          {workspaces.length > 0 ? (
            <Link to="/app/dashboard" className="text-link">
              Continue to Dashboard
            </Link>
          ) : (
            <span />
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void logout()}
          >
            Sign Out
          </button>
        </div>
      </div>
    </main>
  );
}
