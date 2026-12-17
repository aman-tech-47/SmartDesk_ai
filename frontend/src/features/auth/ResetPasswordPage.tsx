import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../../services/apiClient";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import { authApi } from "../../services/authApi";

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError("Reset link is missing a token. Request a new password reset.");
      return;
    }
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (confirmPassword !== newPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.resetPassword(token, newPassword);
      setSuccessMessage(res.message);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to reset password right now."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <Link to="/" className="brand-mark" aria-label="Zuno home">
            <ZunoLogo size={28} />
          </Link>
          <h1>Choose a new password</h1>
          <p>Enter a strong new password for your account.</p>
        </div>

        {!token && !successMessage && (
          <div className="alert alert-error" role="alert">
            <span>
              Password reset token is missing. Request a new reset email.
            </span>
          </div>
        )}

        {error && (
          <div className="alert alert-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        {successMessage ? (
          <>
            <div className="alert alert-info" role="status">
              <span>{successMessage}</span>
            </div>
            <Link
              to="/login"
              className="btn btn-primary"
              style={{
                width: "100%",
                display: "inline-block",
                textAlign: "center",
              }}
            >
              Proceed to Log In
            </Link>
          </>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <div className="form-group">
              <label htmlFor="reset-new-password" className="form-label">
                New Password
              </label>
              <input
                id="reset-new-password"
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
              <label htmlFor="reset-confirm-password" className="form-label">
                Confirm New Password
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                className="form-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                autoComplete="new-password"
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%" }}
              disabled={submitting || !token}
            >
              {submitting ? "Updating Password..." : "Reset Password"}
            </button>
          </form>
        )}

        <div className="auth-footer-links">
          <Link to="/forgot-password" className="text-link">
            Request New Reset Link
          </Link>
          <Link to="/login" className="text-link">
            Back to Log In
          </Link>
        </div>
      </div>
    </main>
  );
}
