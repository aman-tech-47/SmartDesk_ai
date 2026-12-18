import { ArrowRightLeft, Copy, Plus, Trash2, UserPlus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../app/AuthContext";
import { useWorkspace } from "../../app/WorkspaceContext";
import {
  ASSIGNABLE_ROLES,
  ROLE_LABELS,
  usePermissionErrorHandler,
  usePermissions,
} from "../../app/permissions";
import { ErrorAlert } from "../../components/ui/ErrorAlert";
import { LoadingState } from "../../components/ui/LoadingState";
import { Modal } from "../../components/ui/Modal";
import { ApiError } from "../../services/apiClient";
import { workspaceApi } from "../../services/workspaceApi";
import type {
  AssignableWorkspaceRole,
  WorkspaceInvitation,
  WorkspaceMember,
} from "../../types/api";

export function TeamPage() {
  const { user } = useAuth();
  const { activeWorkspace, reloadWorkspaces } = useWorkspace();
  const {
    canInviteMembers,
    canManageMembers,
    canManageRoles,
    canTransferOwnership,
    canManageMember,
  } = usePermissions();
  const permissionError = usePermissionErrorHandler();

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<AssignableWorkspaceRole>("member");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState("");
  const [transferConfirm, setTransferConfirm] = useState("");
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);

  const canManageAnyMember = canManageRoles || canManageMembers;
  const transferCandidates = members.filter(
    (member) => member.role !== "owner" && member.user_id !== user?.id
  );

  const loadTeam = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const memberList = await workspaceApi.listMembers(activeWorkspace.id);
      setMembers(memberList);
      if (canInviteMembers) {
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
  }, [activeWorkspace, canInviteMembers]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const refreshAfterAccessOrMissingError = useCallback(
    async (err: unknown) => {
      if (
        err instanceof ApiError &&
        (err.status === 403 || err.status === 404)
      ) {
        await loadTeam();
      }
    },
    [loadTeam]
  );

  const openInviteModal = () => {
    if (!canInviteMembers) return;
    setInviteEmail("");
    setInviteRole("member");
    setInviteError(null);
    setInviteOpen(true);
  };

  const handleInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !canInviteMembers) return;
    setInviteError(null);

    const cleanedEmail = inviteEmail.trim().toLowerCase();
    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
      setInviteError("Enter a valid email address.");
      return;
    }
    if (!ASSIGNABLE_ROLES.includes(inviteRole)) {
      setInviteError("Select a valid invitation role.");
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
        `Invitation created for ${created.email} as ${ROLE_LABELS[created.role]}. Share the invite link below.`
      );
      await loadTeam();
    } catch (err) {
      setInviteError(permissionError(err, "Could not create invitation."));
      await refreshAfterAccessOrMissingError(err);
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
    if (!activeWorkspace || !canInviteMembers) return;
    if (!window.confirm(`Revoke pending invitation for ${inv.email}?`)) return;
    setBusyId(inv.id);
    setError(null);
    setFeedback(null);
    try {
      await workspaceApi.revokeInvitation(activeWorkspace.id, inv.id);
      setFeedback(`Revoked invitation for ${inv.email}.`);
      await loadTeam();
    } catch (err) {
      const message = permissionError(err, "Could not revoke invitation.");
      await refreshAfterAccessOrMissingError(err);
      setError(message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleChange = async (
    member: WorkspaceMember,
    newRole: AssignableWorkspaceRole
  ) => {
    if (
      !activeWorkspace ||
      !canManageRoles ||
      !canManageMember(member, user?.id) ||
      member.role === newRole
    ) {
      return;
    }
    if (
      !window.confirm(
        `Change ${member.full_name}'s role from ${
          ROLE_LABELS[member.role]
        } to ${ROLE_LABELS[newRole]}?`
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
      setFeedback(
        `Updated ${member.full_name}'s role to ${ROLE_LABELS[newRole]}.`
      );
      await loadTeam();
    } catch (err) {
      const message = permissionError(err, "Could not update role.");
      await refreshAfterAccessOrMissingError(err);
      setError(message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveMember = async (member: WorkspaceMember) => {
    if (
      !activeWorkspace ||
      !canManageMembers ||
      !canManageMember(member, user?.id)
    ) {
      return;
    }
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
      const message = permissionError(err, "Could not remove member.");
      await refreshAfterAccessOrMissingError(err);
      setError(message);
    } finally {
      setBusyId(null);
    }
  };

  const openTransferModal = () => {
    if (!canTransferOwnership) return;
    setTransferTargetId("");
    setTransferConfirm("");
    setTransferError(null);
    setTransferOpen(true);
  };

  const handleTransferSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !canTransferOwnership) return;
    setTransferError(null);

    const target = members.find(
      (member) => member.user_id === transferTargetId
    );
    if (!target || target.role === "owner" || target.user_id === user?.id) {
      setTransferError("Select an eligible workspace member.");
      return;
    }
    if (transferConfirm.trim() !== activeWorkspace.name) {
      setTransferError(
        `Type "${activeWorkspace.name}" exactly to confirm ownership transfer.`
      );
      return;
    }

    setTransferring(true);
    try {
      await workspaceApi.transferOwnership(activeWorkspace.id, target.user_id);
      setTransferOpen(false);
      setFeedback(
        `Ownership transferred to ${target.full_name}. You are now an admin.`
      );
      await Promise.all([reloadWorkspaces(), loadTeam()]);
    } catch (err) {
      const message = permissionError(err, "Could not transfer ownership.");
      await refreshAfterAccessOrMissingError(err);
      setTransferError(message);
    } finally {
      setTransferring(false);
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

        {(canInviteMembers || canTransferOwnership) && (
          <div className="page-header-actions">
            {canTransferOwnership && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={openTransferModal}
              >
                <ArrowRightLeft size={16} aria-hidden="true" />
                <span>Transfer Ownership</span>
              </button>
            )}
            {canInviteMembers && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={openInviteModal}
              >
                <UserPlus size={16} aria-hidden="true" />
                <span>Invite Member</span>
              </button>
            )}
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

      {!canInviteMembers && activeWorkspace && (
        <div className="alert alert-info" role="status">
          <span>
            You can view workspace members. Only owners and admins can invite or
            manage members.
          </span>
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
                  {canManageAnyMember && (
                    <th style={{ textAlign: "right" }}>Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {members.map((member) => {
                  const isBusy = busyId === member.user_id;
                  const canManageThisMember = canManageMember(
                    member,
                    user?.id
                  );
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
                        {canManageRoles && canManageThisMember ? (
                          <select
                            className="form-input compact-select"
                            aria-label={`Role for ${member.full_name}`}
                            value={member.role}
                            disabled={isBusy}
                            onChange={(e) =>
                              void handleRoleChange(
                                member,
                                e.target.value as AssignableWorkspaceRole
                              )
                            }
                          >
                            {ASSIGNABLE_ROLES.map((roleOption) => (
                              <option key={roleOption} value={roleOption}>
                                {ROLE_LABELS[roleOption]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="role-badge">{member.role}</span>
                        )}
                      </td>
                      <td>{new Date(member.joined_at).toLocaleDateString()}</td>
                      {canManageAnyMember && (
                        <td style={{ textAlign: "right" }}>
                          {canManageMembers && canManageThisMember && (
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

          {canInviteMembers && (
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
                  onClick={openInviteModal}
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
                setInviteRole(e.target.value as AssignableWorkspaceRole)
              }
            >
              {ASSIGNABLE_ROLES.map((roleOption) => (
                <option key={roleOption} value={roleOption}>
                  {ROLE_LABELS[roleOption]}
                </option>
              ))}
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

      {activeWorkspace && canTransferOwnership && (
        <Modal
          title="Transfer Workspace Ownership"
          isOpen={transferOpen}
          isDirty={Boolean(transferTargetId || transferConfirm)}
          onClose={() => setTransferOpen(false)}
        >
          {transferError && <ErrorAlert message={transferError} />}
          <div className="alert alert-info" role="note">
            <span>
              Transferring ownership makes the selected member the workspace
              owner. The new owner gets full control, including workspace
              settings, member management, ownership transfer, and workspace
              deletion. You will become an Admin and lose owner-only controls.
              The new owner must transfer ownership back to reverse this.
            </span>
          </div>
          {transferCandidates.length === 0 ? (
            <p className="text-muted-sm">
              There are no other workspace members eligible to receive
              ownership. Invite a member first.
            </p>
          ) : (
            <form onSubmit={handleTransferSubmit} noValidate>
              <div className="form-group">
                <label htmlFor="transfer-owner-select" className="form-label">
                  New Owner
                </label>
                <select
                  id="transfer-owner-select"
                  className="form-input"
                  value={transferTargetId}
                  onChange={(e) => setTransferTargetId(e.target.value)}
                  required
                >
                  <option value="">Select a workspace member</option>
                  {transferCandidates.map((member) => (
                    <option key={member.user_id} value={member.user_id}>
                      {member.full_name} ({member.email}) —{" "}
                      {ROLE_LABELS[member.role]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="transfer-confirm-input" className="form-label">
                  Type <strong>{activeWorkspace.name}</strong> to confirm
                  ownership transfer
                </label>
                <input
                  id="transfer-confirm-input"
                  type="text"
                  className="form-input"
                  value={transferConfirm}
                  onChange={(e) => setTransferConfirm(e.target.value)}
                  placeholder={activeWorkspace.name}
                  required
                />
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setTransferOpen(false)}
                  disabled={transferring}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-danger"
                  disabled={
                    transferring ||
                    !transferTargetId ||
                    transferConfirm.trim() !== activeWorkspace.name
                  }
                >
                  {transferring ? "Transferring..." : "Transfer Ownership"}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
