import { Link } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";

export function NotFoundPage() {
  const { user } = useAuth();

  return (
    <main className="auth-page">
      <div className="auth-card" style={{ textAlign: "center" }}>
        <h1 style={{ marginTop: 0 }}>Page not found</h1>
        <p style={{ color: "var(--text-muted)" }}>
          The page you requested does not exist or may have moved.
        </p>
        <Link
          to={user ? "/app/dashboard" : "/"}
          className="btn btn-primary"
        >
          {user ? "Return to Dashboard" : "Return Home"}
        </Link>
      </div>
    </main>
  );
}
