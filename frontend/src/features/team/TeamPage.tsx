import { Copy, Plus, Trash2, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { workspaceApi } from "../../services/workspaceApi";
import type { WorkspaceInvitation, WorkspaceMember } from "../../types/api";

export function TeamPage() {
  const { user } = useAuth();
  const { activeWorkspace, reloadWorkspaces } = useWorkspace();

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const canManage =
    activeWorkspace?.role === "owner" || activeWorkspace?.role === "admin";

  const loadTeam = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const memberList = await workspaceApi.listMembers(activeWorkspace.id);
      setMembers(memberList);
      if (
        activeWorkspace.role === "owner" ||
        activeWorkspace.role === "admin"
      ) {
        const inviteList = await workspaceApi.listInvitations(
          activeWorkspace.id
        );
        setInvitations(inviteList);
      } else {
        setInvitations([]);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load team members."
      );
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const handleInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    setInviteError(null);

    const cleanedEmail = inviteEmail.trim().toLowerCase();
    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      setInviteError("Enter a valid email address.");
      return;
    }

    setInviting(true);
    try {
      const created = await workspaceApi.createInvitation(
        activeWorkspace.id,
        cleanedEmail,
        inviteRole
      );
      setInviteEmail("");
      setInviteRole("member");
      setInviteOpen(false);
      setFeedback(
        `Invitation created for ${created.email}. Share the invite link below.`
      );
      await loadTeam();
    } catch (err) {
      setInviteError(
        err instanceof ApiError ? err.message : "Could not create invitation."
      );
    } finally {
      setInviting(false);
    }
  };

  const handleCopyInviteLink = async (inv: WorkspaceInvitation) => {
    const url = `${window.location.origin}/invite/${inv.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setFeedback(`Copied invite link for ${inv.email}.`);
    } catch {
      setFeedback(`Invite link: ${url}`);
    }
  };

  const handleRevokeInvite = async (inv: WorkspaceInvitation) => {
    if (!activeWorkspace) return;
    if (!window.confirm(`Revoke pending invitation for ${inv.email}?`)) return;
    setBusyId(inv.id);
    setError(null);
    setFeedback(null);
    try {
      await workspaceApi.revokeInvitation(activeWorkspace.id, inv.id);
      setFeedback(`Revoked invitation for ${inv.email}.`);
      await loadTeam();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not revoke invitation."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleChange = async (
    member: WorkspaceMember,
    newRole: "admin" | "member"
  ) => {
    if (!activeWorkspace) return;
    if (
      !window.confirm(
        `Change ${member.full_name}'s role to ${newRole}?`
      )
    ) {
      return;
    }
    setBusyId(member.user_id);
    setError(null);
    setFeedback(null);
    try {
      await workspaceApi.updateMemberRole(
        activeWorkspace.id,
        member.user_id,
        newRole
      );
      setFeedback(`Updated ${member.full_name}'s role to ${newRole}.`);
      await loadTeam();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update role.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveMember = async (member: WorkspaceMember) => {
    if (!activeWorkspace) return;
    if (
      !window.confirm(
        `Remove ${member.full_name} from ${activeWorkspace.name}? Their past tasks, notes, and activity in this workspace will remain.`
      )
    ) {
      return;
    }
    setBusyId(member.user_id);
    setError(null);
    setFeedback(null);
    try {
      await workspaceApi.removeMember(activeWorkspace.id, member.user_id);
      setFeedback(`Removed ${member.full_name} from the workspace.`);
      await Promise.all([loadTeam(), reloadWorkspaces()]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not remove member."
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Team</h1>
          <p className="page-description">
            Members and invitations for <strong>{activeWorkspace?.name}</strong>.
          </p>
        </div>

        {canManage && (
          <div className="page-header-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setInviteEmail("");
                setInviteRole("member");
                setInviteError(null);
                setInviteOpen(true);
              }}
            >
              <UserPlus size={16} aria-hidden="true" />
              <span>Invite Member</span>
            </button>
          </div>
        )}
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

      {error && <ErrorAlert message={error} onRetry={() => void loadTeam()} />}

      {loading ? (
        <LoadingState label="Loading team members..." />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            className="card table-wrapper"
            tabIndex={0}
            role="region"
            aria-label="Workspace members"
          >
            <h2 className="section-heading">Members ({members.length})</h2>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Joined</th>
                  {canManage && <th style={{ textAlign: "right" }}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const isOwner = member.role === "owner";
                  const isSelf = member.user_id === user?.id;
                  const isBusy = busyId === member.user_id;
                  return (
                    <tr key={member.user_id}>
                      <td>
                        <span className="member-cell">
                          <span className="avatar-initial" aria-hidden="true">
                            {member.full_name.trim().charAt(0).toUpperCase()}
                          </span>
                          <span>{member.full_name}</span>
                        </span>
                      </td>
                      <td>
                        <span className="member-email">{member.email}</span>
                      </td>
                      <td>
                        {canManage && !isOwner && !isSelf ? (
                          <select
                            className="form-input compact-select"
                            aria-label={`Role for ${member.full_name}`}
                            value={member.role}
                            disabled={isBusy}
                            onChange={(e) =>
                              void handleRoleChange(
                                member,
                                e.target.value as "admin" | "member"
                              )
                            }
                          >
                            <option value="member">member</option>
                            <option value="admin">admin</option>
                          </select>
                        ) : (
                          <span className="role-badge">{member.role}</span>
                        )}
                      </td>
                      <td>{new Date(member.joined_at).toLocaleDateString()}</td>
                      {canManage && (
                        <td style={{ textAlign: "right" }}>
                          {!isOwner && !isSelf && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm text-danger row-action-btn"
                              aria-label={`Remove ${member.full_name}`}
                              title="Remove member"
                              disabled={isBusy}
                              onClick={() => void handleRemoveMember(member)}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {canManage && (
            <div
              className="card table-wrapper"
              tabIndex={0}
              role="region"
              aria-label="Pending invitations"
            >
              <div className="section-header-row">
                <h2 className="section-heading" style={{ margin: 0 }}>
                  Pending Invitations ({invitations.length})
                </h2>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setInviteOpen(true)}
                >
                  <Plus size={14} aria-hidden="true" /> Invite Member
                </button>
              </div>

              {invitations.length === 0 ? (
                <p className="text-muted-sm" style={{ margin: 0 }}>
                  No pending invitations. Invite teammates to generate a secure
                  invitation link.
                </p>
              ) : (
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Sent</th>
                      <th style={{ textAlign: "right" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invitations.map((inv) => {
                      const isBusy = busyId === inv.id;
                      return (
                        <tr key={inv.id}>
                          <td>{inv.email}</td>
                          <td>
                            <span className="role-badge">{inv.role}</span>
                          </td>
                          <td>
                            <span className="badge badge-status-todo">
                              Pending
                            </span>
                          </td>
                          <td>
                            {new Date(inv.created_at).toLocaleDateString()}
                          </td>
                          <td>
                            <div className="row-actions">
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => void handleCopyInviteLink(inv)}
                                disabled={isBusy}
                              >
                                <Copy size={14} aria-hidden="true" />
                                <span>Copy Invite Link</span>
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm text-danger row-action-btn"
                                aria-label={`Revoke invitation for ${inv.email}`}
                                title="Revoke invitation"
                                onClick={() => void handleRevokeInvite(inv)}
                                disabled={isBusy}
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}

      <Modal
        title="Invite Workspace Member"
        isOpen={inviteOpen}
        isDirty={inviteEmail.trim().length > 0}
        onClose={() => setInviteOpen(false)}
      >
        {inviteError && <ErrorAlert message={inviteError} />}
        <form onSubmit={handleInviteSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="invite-email-input" className="form-label">
              Email Address <span className="text-danger">*</span>
            </label>
            <input
              id="invite-email-input"
              type="email"
              className="form-input"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@example.com"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="invite-role-select" className="form-label">
              Role
            </label>
            <select
              id="invite-role-select"
              className="form-input"
              value={inviteRole}
              onChange={(e) =>
                setInviteRole(e.target.value as "member" | "admin")
              }
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
          </div>

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setInviteOpen(false)}
              disabled={inviting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={inviting}
            >
              {inviting ? "Sending..." : "Send Invitation"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
