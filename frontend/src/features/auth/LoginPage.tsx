import { useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { ApiError } from "../../services/apiClient";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import {
  GoogleSignInButton,
  getGoogleClientId,
} from "../../components/auth/GoogleSignInButton";
import { authApi } from "../../services/authApi";

export function LoginPage() {
  const { login, loginWithGoogle } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from =
    (location.state as { from?: string } | null)?.from || "/app/dashboard";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verificationRequired, setVerificationRequired] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const googleSubmittingRef = useRef(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (googleSubmittingRef.current) return;
    setError(null);
    setResendMessage(null);
    setVerificationRequired(false);

    if (!email.trim() || !password) {
      setError("Please enter both your email and password.");
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (
          err.status === 403 &&
          err.message.toLowerCase().includes("verification")
        ) {
          setVerificationRequired(true);
        }
      } else {
        setError("Unable to sign in right now.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleCredential = async (credential: string) => {
    if (googleSubmittingRef.current || submitting) return;
    googleSubmittingRef.current = true;
    setGoogleSubmitting(true);
    setError(null);
    setResendMessage(null);
    setVerificationRequired(false);
    try {
      await loginWithGoogle(credential);
      navigate(from, { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to sign in with Google right now."
      );
    } finally {
      googleSubmittingRef.current = false;
      setGoogleSubmitting(false);
    }
  };

  const handleGoogleCancel = () => {
    if (googleSubmittingRef.current) return;
    setError("Google sign-in was cancelled. You can try again.");
  };

  const handleResendVerification = async () => {
    if (!email.trim()) return;
    setResendMessage(null);
    setError(null);
    setResending(true);
    try {
      const res = await authApi.resendVerification(email.trim());
      setResendMessage(res.message);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to resend verification email."
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <main className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <Link to="/" className="brand-mark" aria-label="Zuno home">
            <ZunoLogo size={28} />
          </Link>
          <h1>Welcome back</h1>
          <p>Sign in to open your Zuno workspace.</p>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            <div>
              <span>{error}</span>
              {verificationRequired && email.trim() && (
                <div style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void handleResendVerification()}
                    disabled={resending}
                  >
                    {resending
                      ? "Sending..."
                      : "Resend Verification Email"}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {resendMessage && (
          <div className="alert alert-info" role="status">
            <span>{resendMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-group">
            <label htmlFor="login-email" className="form-label">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              className="form-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@example.com"
              autoComplete="email"
              required
            />
          </div>

          <div className="form-group">
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <label htmlFor="login-password" className="form-label">
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-link"
                style={{ fontSize: "0.875rem" }}
              >
                Forgot Password?
              </Link>
            </div>
            <input
              id="login-password"
              type="password"
              className="form-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              autoComplete="current-password"
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%" }}
            disabled={submitting || googleSubmitting}
          >
            {submitting ? "Signing In..." : "Log In"}
          </button>
        </form>

        {getGoogleClientId() && (
          <>
            <div className="auth-divider" role="separator">
              <span>or</span>
            </div>
            <GoogleSignInButton
              onCredential={(credential) =>
                void handleGoogleCredential(credential)
              }
              onCancel={handleGoogleCancel}
              loading={googleSubmitting}
              disabled={submitting || googleSubmitting}
              text="signin_with"
            />
          </>
        )}

        <div className="auth-footer-links">
          <span>
            New to Zuno?{" "}
            <Link to="/register" className="text-link">
              Create Account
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
