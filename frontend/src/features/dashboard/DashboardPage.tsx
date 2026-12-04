import { CheckSquare, FolderKanban, Sparkles, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { EmptyState } from "../../components/ui/EmptyState";

export function DashboardPage() {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            Welcome, {user?.full_name.split(" ")[0] || "there"}
          </h1>
          <p className="page-description">
            Active workspace: <strong>{activeWorkspace?.name}</strong> (role:{" "}
            <span style={{ textTransform: "capitalize" }}>
              {activeWorkspace?.role}
            </span>
            )
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link to="/app/team" className="btn btn-secondary">
            View Team
          </Link>
          <Link to="/app/settings" className="btn btn-primary">
            Workspace Settings
          </Link>
        </div>
      </div>

      <div className="stats-grid">
        <div className="card">
          <div className="stat-label">To Do</div>
          <div className="stat-value">0</div>
          <Link to="/app/tasks" className="text-link" style={{ fontSize: "0.84rem" }}>
            Open My Tasks
          </Link>
        </div>
        <div className="card">
          <div className="stat-label">In Progress</div>
          <div className="stat-value">0</div>
          <Link to="/app/tasks" className="text-link" style={{ fontSize: "0.84rem" }}>
            View active work
          </Link>
        </div>
        <div className="card">
          <div className="stat-label">Completed</div>
          <div className="stat-value">0</div>
          <Link to="/app/reports" className="text-link" style={{ fontSize: "0.84rem" }}>
            View reports
          </Link>
        </div>
        <div className="card">
          <div className="stat-label">Workspace Members</div>
          <div className="stat-value">{activeWorkspace?.member_count ?? 1}</div>
          <Link to="/app/team" className="text-link" style={{ fontSize: "0.84rem" }}>
            Manage team
          </Link>
        </div>
      </div>

      <div className="two-col-grid">
        <EmptyState
          icon={<CheckSquare size={28} color="var(--primary)" />}
          title="Tasks arrive in Phase 2"
          description="Your workspace and authentication shell are ready. Next up: creating, assigning, and filtering tasks."
          action={
            <Link to="/app/tasks" className="btn btn-secondary btn-sm">
              Go to My Tasks
            </Link>
          }
        />
        <EmptyState
          icon={<FolderKanban size={28} color="var(--primary)" />}
          title="Projects & Events in Phase 3"
          description="Group tasks under projects and plan events with preparation checklists and timezone support."
          action={
            <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
              <Link to="/app/projects" className="btn btn-secondary btn-sm">
                Projects
              </Link>
              <Link to="/app/events" className="btn btn-secondary btn-sm">
                <Sparkles size={14} /> Events
              </Link>
            </div>
          }
        />
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Users size={20} color="var(--primary)" />
            <div>
              <strong>Phase 1 Foundation Active</strong>
              <div style={{ color: "var(--text-muted)", fontSize: "0.88rem" }}>
                Account registration, session cookies, workspace switching, and
                profile/settings APIs are live.
              </div>
            </div>
          </div>
          <Link to="/app/profile" className="btn btn-ghost btn-sm">
            Edit My Profile
          </Link>
        </div>
      </div>
    </div>
  );
}
