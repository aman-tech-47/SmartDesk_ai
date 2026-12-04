import { useCallback, useEffect, useState } from "react";
import { useWorkspace } from "../../app/WorkspaceContext";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { workspaceApi } from "../../services/workspaceApi";
import type { WorkspaceMember } from "../../types/api";

export function TeamPage() {
  const { activeWorkspace } = useWorkspace();
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMembers = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const data = await workspaceApi.listMembers(activeWorkspace.id);
      setMembers(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load team members."
      );
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Team</h1>
          <p className="page-description">
            Members of <strong>{activeWorkspace?.name}</strong>. Member
            invitations will be added in Phase 4.
          </p>
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading team members..." />
      ) : error ? (
        <ErrorAlert message={error} onRetry={() => void loadMembers()} />
      ) : (
        <div className="card table-wrapper">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.user_id}>
                  <td>{member.full_name}</td>
                  <td>{member.email}</td>
                  <td>
                    <span className="role-badge">{member.role}</span>
                  </td>
                  <td>{new Date(member.joined_at).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
