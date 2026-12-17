import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import { ApiError } from "../../services/apiClient";
import { workspaceApi } from "../../services/workspaceApi";

function extractToken(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/\/invite\/([^/?#]+)/);
  return match ? match[1] : trimmed;
}

export function WorkspaceOnboardingPage() {
  const { user, logout } = useAuth();
  const { workspaces, createWorkspace, reloadWorkspaces, selectWorkspace } =
    useWorkspace();
  const navigate = useNavigate();

  const [name, setName] = useState(
    user ? `${user.full_name.split(" ")[0]}'s Workspace` : ""
  );
  const [inviteInput, setInviteInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [joining, setJoining] = useState(false);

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

  const handleAcceptInvite = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const token = extractToken(inviteInput);
    if (!token) {
      setError("Paste an invitation link or token to join.");
      return;
    }

    setJoining(true);
    try {
      const joined = await workspaceApi.acceptInvitation(token);
      await reloadWorkspaces();
      selectWorkspace(joined.id);
      navigate("/app/dashboard", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to accept invitation."
      );
    } finally {
      setJoining(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="brand-mark">
            <ZunoLogo size={28} />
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
            disabled={submitting || joining}
          >
            {submitting ? "Creating Workspace..." : "Create Workspace"}
          </button>
        </form>

        <div className="dropdown-divider" style={{ margin: "20px 0" }} />

        <form onSubmit={handleAcceptInvite} noValidate>
          <div className="form-group">
            <label htmlFor="invite-token-input" className="form-label">
              Join Workspace / Accept Invitation
            </label>
            <input
              id="invite-token-input"
              type="text"
              className="form-input"
              value={inviteInput}
              onChange={(e) => setInviteInput(e.target.value)}
              placeholder="Paste invite link or token"
            />
          </div>
          <button
            type="submit"
            className="btn btn-secondary"
            style={{ width: "100%" }}
            disabled={joining || submitting}
          >
            {joining ? "Joining..." : "Accept Invitation"}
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
