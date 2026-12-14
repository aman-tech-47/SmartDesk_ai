import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { ApiError } from "../../services/apiClient";
import { authApi } from "../../services/authApi";

export function ProfilePage() {
  const { user, updateProfile, logout } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState(user?.full_name || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!fullName.trim()) {
      setError("Full name cannot be empty.");
      return;
    }

    setSaving(true);
    try {
      await updateProfile(fullName.trim());
      setSuccess("Profile updated successfully.");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to update profile."
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);

    if (!currentPassword) {
      setPwError("Current password is required.");
      return;
    }
    if (newPassword.length < 8) {
      setPwError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError("New passwords do not match.");
      return;
    }

    setChangingPassword(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwSuccess(
        "Password updated successfully. All active sessions have been revoked."
      );
    } catch (err) {
      setPwError(
        err instanceof ApiError ? err.message : "Could not change password."
      );
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">My Profile</h1>
          <p className="page-description">
            View and update your personal SmartDesk account details.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => void handleSignOut()}
        >
          Sign Out
        </button>
      </div>

      <div className="two-col-grid">
        <div className="card">
          <h2 className="section-heading">Account Information</h2>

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
              <label htmlFor="profile-full-name" className="form-label">
                Full Name
              </label>
              <input
                id="profile-full-name"
                type="text"
                className="form-input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="profile-email" className="form-label">
                Email
              </label>
              <input
                id="profile-email"
                type="email"
                className="form-input"
                value={user?.email || ""}
                disabled
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </form>
        </div>

        <div className="card">
          <h2 className="section-heading">Change Password</h2>

          {pwError && (
            <div className="alert alert-error" role="alert">
              <span>{pwError}</span>
            </div>
          )}
          {pwSuccess && (
            <div className="alert alert-success" role="status">
              <span>{pwSuccess}</span>
            </div>
          )}

          <form onSubmit={handlePasswordSubmit} noValidate>
            <div className="form-group">
              <label htmlFor="current-password-input" className="form-label">
                Current Password
              </label>
              <input
                id="current-password-input"
                type="password"
                className="form-input"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="new-password-input" className="form-label">
                New Password
              </label>
              <input
                id="new-password-input"
                type="password"
                className="form-input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                autoComplete="new-password"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="confirm-new-password-input" className="form-label">
                Confirm New Password
              </label>
              <input
                id="confirm-new-password-input"
                type="password"
                className="form-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-secondary"
              disabled={changingPassword}
            >
              {changingPassword ? "Updating..." : "Change Password"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
