import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { ApiError } from "../../services/apiClient";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import { authApi } from "../../services/authApi";

export function RegisterPage() {
  const { register } = useAuth();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [registeredEmail, setRegisteredEmail] = useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(
    null
  );
  const [resending, setResending] = useState(false);

  const validate = (): boolean => {
    const errors: Record<string, string> = {};
    if (!fullName.trim()) {
      errors.fullName = "Full name is required.";
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errors.email = "Enter a valid email address.";
    }
    if (password.length < 8) {
      errors.password = "Password must be at least 8 characters.";
    }
    if (confirmPassword !== password) {
      errors.confirmPassword = "Passwords do not match.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!validate()) return;

    setSubmitting(true);
    try {
      const response = await register({
        full_name: fullName.trim(),
        email: email.trim(),
        password,
      });
      setRegisteredEmail(response.user.email);
      setVerificationNotice(response.message);
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to create account right now."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!registeredEmail) return;
    setFormError(null);
    setResending(true);
    try {
      const res = await authApi.resendVerification(registeredEmail);
      setVerificationNotice(res.message);
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to resend verification email right now."
      );
    } finally {
      setResending(false);
    }
  };

  if (registeredEmail) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <div className="auth-header">
            <Link to="/" className="brand-mark" aria-label="Zuno home">
              <ZunoLogo size={28} />
            </Link>
            <h1>Verify your email</h1>
            <p>
              We sent a verification link to <strong>{registeredEmail}</strong>.
            </p>
          </div>

          {formError && (
            <div className="alert alert-error" role="alert">
              <span>{formError}</span>
            </div>
          )}

          {verificationNotice && (
            <div className="alert alert-info" role="status">
              <span>{verificationNotice}</span>
            </div>
          )}

          <p style={{ fontSize: "0.95rem", color: "var(--text-muted)", marginBottom: 16 }}>
            Please verify your email address within 30 minutes before logging
            in. If you do not see the email, check your spam folder or request a
            new link below.
          </p>

          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: "100%", marginBottom: 12 }}
            onClick={() => void handleResend()}
            disabled={resending}
          >
            {resending
              ? "Sending Verification Email..."
              : "Resend Verification Email"}
          </button>

          <Link
            to="/login"
            className="btn btn-primary"
            style={{ width: "100%", display: "inline-block", textAlign: "center" }}
          >
            Go to Log In
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <Link to="/" className="brand-mark" aria-label="Zuno home">
            <ZunoLogo size={28} />
          </Link>
          <h1>Create your account</h1>
          <p>Start organizing your tasks, projects, and events.</p>
        </div>

        {formError && (
          <div className="alert alert-error" role="alert">
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="register-full-name" className="form-label">
              Full Name
            </label>
            <input
              id="register-full-name"
              type="text"
              className="form-input"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Alex Rivera"
              autoComplete="name"
              required
            />
            {fieldErrors.fullName && (
              <span className="field-error">{fieldErrors.fullName}</span>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="register-email" className="form-label">
              Email
            </label>
            <input
              id="register-email"
              type="email"
              className="form-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@example.com"
              autoComplete="email"
              required
            />
            {fieldErrors.email && (
              <span className="field-error">{fieldErrors.email}</span>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="register-password" className="form-label">
              Password
            </label>
            <input
              id="register-password"
              type="password"
              className="form-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              required
            />
            {fieldErrors.password && (
              <span className="field-error">{fieldErrors.password}</span>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="register-confirm-password" className="form-label">
              Confirm Password
            </label>
            <input
              id="register-confirm-password"
              type="password"
              className="form-input"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              autoComplete="new-password"
              required
            />
            {fieldErrors.confirmPassword && (
              <span className="field-error">{fieldErrors.confirmPassword}</span>
            )}
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%" }}
            disabled={submitting}
          >
            {submitting ? "Creating Account..." : "Create Account"}
          </button>
        </form>

        <div className="auth-footer-links">
          <span>
            Already have an account?{" "}
            <Link to="/login" className="text-link">
              Log In
            </Link>
          </span>
          <Link to="/" className="text-link">
            Back to Home
          </Link>
        </div>
      </div>
    </main>
  );
}
