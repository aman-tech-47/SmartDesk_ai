import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../../services/apiClient";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import { authApi } from "../../services/authApi";
import type { MessageResponse } from "../../types/api";

const inFlightVerifications = new Map<string, Promise<MessageResponse>>();

function verifyOnce(token: string): Promise<MessageResponse> {
  const existing = inFlightVerifications.get(token);
  if (existing) {
    return existing;
  }
  const request = authApi.verifyEmail(token).finally(() => {
    window.setTimeout(() => {
      inFlightVerifications.delete(token);
    }, 5_000);
  });
  inFlightVerifications.set(token, request);
  return request;
}

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";

  const [status, setStatus] = useState<"loading" | "success" | "error">(
    token ? "loading" : "error"
  );
  const [message, setMessage] = useState<string>(
    token
      ? "Verifying your email address..."
      : "Verification link is missing a token."
  );

  const [resendEmail, setResendEmail] = useState("");
  const [resendStatus, setResendStatus] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Verification link is missing a token.");
      return;
    }

    let cancelled = false;
    setStatus("loading");
    setMessage("Verifying your email address...");

    verifyOnce(token)
      .then((res) => {
        if (!cancelled) {
          setStatus("success");
          setMessage(res.message);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setStatus("error");
          setMessage(
            err instanceof ApiError
              ? err.message
              : "Verification link is invalid or expired."
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleResend = async (e: FormEvent) => {
    e.preventDefault();
    setResendError(null);
    setResendStatus(null);
    if (!resendEmail.trim()) {
      setResendError("Enter your email address.");
      return;
    }

    setResending(true);
    try {
      const res = await authApi.resendVerification(resendEmail.trim());
      setResendStatus(res.message);
    } catch (err) {
      setResendError(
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
          <h1>
            {status === "loading" && "Verifying your email"}
            {status === "success" && "Email verified"}
            {status === "error" && "Verification issue"}
          </h1>
        </div>

        {status === "loading" && (
          <div className="alert alert-info" role="status">
            <span>{message}</span>
          </div>
        )}

        {status === "success" && (
          <>
            <div className="alert alert-info" role="status">
              <span>{message}</span>
            </div>
            <Link
              to="/login"
              className="btn btn-primary"
              style={{ width: "100%", display: "inline-block", textAlign: "center" }}
            >
              Proceed to Log In
            </Link>
          </>
        )}

        {status === "error" && (
          <>
            <div className="alert alert-error" role="alert">
              <span>{message}</span>
            </div>

            {resendStatus && (
              <div className="alert alert-info" role="status">
                <span>{resendStatus}</span>
              </div>
            )}

            {resendError && (
              <div className="alert alert-error" role="alert">
                <span>{resendError}</span>
              </div>
            )}

            <form onSubmit={handleResend} noValidate>
              <div className="form-group">
                <label htmlFor="resend-email" className="form-label">
                  Need a new verification link?
                </label>
                <input
                  id="resend-email"
                  type="email"
                  className="form-input"
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="alex@example.com"
                  autoComplete="email"
                  required
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: "100%" }}
                disabled={resending}
              >
                {resending ? "Sending..." : "Resend Verification Email"}
              </button>
            </form>

            <div className="auth-footer-links">
              <Link to="/login" className="text-link">
                Back to Log In
              </Link>
              <Link to="/register" className="text-link">
                Create Account
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
