import { Calendar, CheckSquare, FolderKanban, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../app/AuthContext";
import { ZunoLogo } from "../../components/branding/ZunoLogo";
import { ThemeToggle } from "../../components/ui/ThemeToggle";

const FEATURES = [
  {
    icon: CheckSquare,
    title: "Tasks & Responsibilities",
    description:
      "Track To Do, In Progress, Blocked, and Completed work with priorities, due dates, and clear ownership.",
  },
  {
    icon: FolderKanban,
    title: "Projects & Progress",
    description:
      "Group related tasks under shared objectives and watch project progress update automatically.",
  },
  {
    icon: Calendar,
    title: "Events & Preparation",
    description:
      "Schedule events with timezone context and link preparation checklists so nothing is missed.",
  },
  {
    icon: ShieldCheck,
    title: "Workspace Isolation",
    description:
      "Keep personal and team workspaces cleanly separated with role-based permissions.",
  },
];

export function LandingPage() {
  const { user } = useAuth();

  return (
    <div>
      <header className="public-header">
        <div className="public-header-inner">
          <Link to="/" className="brand-mark" aria-label="Zuno home">
            <ZunoLogo size={28} />
          </Link>
          <nav className="public-nav" aria-label="Public navigation">
            <a href="#features" className="btn btn-ghost">
              Features
            </a>
            <ThemeToggle />
            {user ? (
              <Link to="/app/dashboard" className="btn btn-primary">
                Open Dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn btn-secondary">
                  Log In
                </Link>
                <Link to="/register" className="btn btn-primary">
                  Get Started
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="hero-section">
          <span className="hero-pill">Workspace for individuals &amp; teams</span>
          <h1 className="hero-title">
            Organize tasks, projects, events, and notes in one calm workspace.
          </h1>
          <p className="hero-subtitle">
            Zuno gives you and your team a single place to plan work,
            coordinate events, track progress, and stay aligned—without the
            clutter of a ticketing system.
          </p>
          <div className="hero-actions">
            <Link to="/register" className="btn btn-primary">
              Get Started
            </Link>
            <Link to="/login" className="btn btn-secondary">
              Log In
            </Link>
            <a href="#features" className="btn btn-ghost">
              Explore Features
            </a>
          </div>
        </section>

        <section id="features" className="features-section">
          <div className="features-grid">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <article key={feature.title} className="card">
                  <div className="feature-icon">
                    <Icon size={20} />
                  </div>
                  <h3>{feature.title}</h3>
                  <p style={{ color: "var(--text-muted)", margin: 0, lineHeight: 1.55 }}>
                    {feature.description}
                  </p>
                </article>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="public-footer">
        <div className="public-footer-inner">
          <span>Zuno &mdash; one calm workspace for tasks, projects, and events.</span>
          <div className="footer-links">
            <a href="#features">About Zuno</a>
            <Link to="/login">Sign In</Link>
            <Link to="/register">Create Account</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
