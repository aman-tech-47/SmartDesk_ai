import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { ApiError } from "../../services/apiClient";
import { workspaceApi } from "../../services/workspaceApi";
import type { WorkspaceInvitePreview } from "../../types/api";

export function InviteAcceptPage() {
  const { token } = useParams<{ token: string }>();
  const { user, isLoading: authLoading } = useAuth();
  const { reloadWorkspaces, selectWorkspace } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();

  const [preview, setPreview] = useState<WorkspaceInvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    setError(null);
    workspaceApi
      .previewInvitation(token)
      .then((data) => setPreview(data))
      .catch((err) =>
        setError(
          err instanceof ApiError
            ? err.message
            : "Could not load invitation details."
        )
      )
      .finally(() => setLoading(false));
  }, [token]);

  const handleAccept = async () => {
    if (!token) return;
    setAccepting(true);
    setError(null);
    try {
      const workspace = await workspaceApi.acceptInvitation(token);
      await reloadWorkspaces();
      selectWorkspace(workspace.id);
      navigate("/app/dashboard", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not accept this invitation."
      );
    } finally {
      setAccepting(false);
    }
  };

  if (loading || authLoading) {
    return <LoadingState label="Loading invitation..." />;
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <Link to="/" className="brand-mark" aria-label="Zuno home">
            <ZunoLogo size={28} />
          </Link>
          <h1>Workspace Invitation</h1>
        </div>

        {error && <ErrorAlert message={error} />}

        {preview && (
          <div>
            <p style={{ marginTop: 0, lineHeight: 1.55 }}>
              <strong>{preview.invited_by_name}</strong> invited{" "}
              <strong>{preview.email}</strong> to join{" "}
              <strong>{preview.workspace_name}</strong> as{" "}
              <span className="role-badge">{preview.role}</span>.
            </p>

            {preview.status !== "pending" ? (
              <div className="alert alert-info">
                <span>
                  This invitation is currently <strong>{preview.status}</strong>.
                </span>
              </div>
            ) : !user ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <p className="text-muted-sm" style={{ margin: 0 }}>
                  Sign in or create an account with <strong>{preview.email}</strong>{" "}
                  to join this workspace.
                </p>
                <Link
                  to="/login"
                  state={{ from: location.pathname }}
                  className="btn btn-primary"
                >
                  Log In to Accept
                </Link>
                <Link
                  to="/register"
                  state={{ from: location.pathname }}
                  className="btn btn-secondary"
                >
                  Create Account
                </Link>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%" }}
                disabled={accepting}
                onClick={() => void handleAccept()}
              >
                {accepting ? "Joining Workspace..." : "Accept Invitation"}
              </button>
            )}
          </div>
        )}

        <div className="auth-footer-links">
          <Link to={user ? "/app/dashboard" : "/"} className="text-link">
            {user ? "Go to Dashboard" : "Back to Home"}
          </Link>
        </div>
      </div>
    </main>
  );
}
