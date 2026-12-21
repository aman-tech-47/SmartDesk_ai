import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useAuth } from "../../app/AuthContext";
import { ApiError } from "../../services/apiClient";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import {
  GoogleSignInButton,
  getGoogleClientId,
} from "../../components/auth/GoogleSignInButton";
import { authApi } from "../../services/authApi";

export function RegisterPage() {
  const { register, loginWithGoogle } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const googleSubmittingRef = useRef(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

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
    if (googleSubmittingRef.current) return;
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

  const handleGoogleCredential = async (credential: string) => {
    if (googleSubmittingRef.current || submitting) return;
    googleSubmittingRef.current = true;
    setGoogleSubmitting(true);
    setFormError(null);
    try {
      await loginWithGoogle(credential);
      navigate("/app/dashboard", { replace: true });
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to sign up with Google right now."
      );
    } finally {
      googleSubmittingRef.current = false;
      setGoogleSubmitting(false);
    }
  };

  const handleGoogleCancel = () => {
    if (googleSubmittingRef.current) return;
    setFormError("Google sign-up was cancelled. You can try again.");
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
          <div className="auth-form-grid">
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
              <div className="password-field">
                <input
                  id="register-password"
                  type={showPassword ? "text" : "password"}
                  className="form-input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {fieldErrors.password && (
                <span className="field-error">{fieldErrors.password}</span>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="register-confirm-password" className="form-label">
                Confirm Password
              </label>
              <div className="password-field">
                <input
                  id="register-confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  className="form-input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  aria-label={
                    showConfirmPassword
                      ? "Hide confirm password"
                      : "Show confirm password"
                  }
                  aria-pressed={showConfirmPassword}
                >
                  {showConfirmPassword ? (
                    <EyeOff size={18} />
                  ) : (
                    <Eye size={18} />
                  )}
                </button>
              </div>
              {fieldErrors.confirmPassword && (
                <span className="field-error">{fieldErrors.confirmPassword}</span>
              )}
            </div>
          </div>

          <button
            type="submit"
            className="btn btn-primary auth-submit-btn"
            disabled={submitting || googleSubmitting}
          >
            <span>{submitting ? "Creating Account..." : "Create Account"}</span>
            <ArrowRight size={18} aria-hidden="true" />
          </button>
        </form>

        {getGoogleClientId() && (
          <>
            <div className="auth-divider" role="separator">
              <span>or sign up with Google</span>
            </div>
            <GoogleSignInButton
              onCredential={(credential) =>
                void handleGoogleCredential(credential)
              }
              onCancel={handleGoogleCancel}
              loading={googleSubmitting}
              disabled={submitting || googleSubmitting}
              text="signup_with"
            />
          </>
        )}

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
