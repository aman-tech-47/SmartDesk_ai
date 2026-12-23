import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./AuthContext";
import { ThemeProvider } from "./ThemeContext";
import { WorkspaceProvider } from "./WorkspaceContext";
import { AppShell } from "../components/layout/AppShell";
import { LoadingState } from "../components/ui/LoadingState";
import { ThemeToggle } from "../components/ui/ThemeToggle";
import { ForgotPasswordPage } from "../features/auth/ForgotPasswordPage";
import { LandingPage } from "../features/auth/LandingPage";
import { LoginPage } from "../features/auth/LoginPage";
import { RegisterPage } from "../features/auth/RegisterPage";
import { ResetPasswordPage } from "../features/auth/ResetPasswordPage";
import { VerifyEmailPage } from "../features/auth/VerifyEmailPage";
import { NotFoundPage } from "../features/common/NotFoundPage";
import { AuditHistoryPage } from "../features/audit/AuditHistoryPage";
import { CalendarPage } from "../features/calendar/CalendarPage";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { EventDetailsPage } from "../features/events/EventDetailsPage";
import { EventsPage } from "../features/events/EventsPage";
import { NoteDetailsPage } from "../features/notes/NoteDetailsPage";
import { NotesPage } from "../features/notes/NotesPage";
import { NotificationsPage } from "../features/notifications/NotificationsPage";
import { ProjectDetailsPage } from "../features/projects/ProjectDetailsPage";
import { ProjectsPage } from "../features/projects/ProjectsPage";
import { ReportsPage } from "../features/reports/ReportsPage";
import { ProfilePage } from "../features/settings/ProfilePage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { TaskDetailsPage } from "../features/tasks/TaskDetailsPage";
import { TasksPage } from "../features/tasks/TasksPage";
import { TeamPage } from "../features/team/TeamPage";
import { InviteAcceptPage } from "../features/workspaces/InviteAcceptPage";
import { WorkspaceOnboardingPage } from "../features/workspaces/WorkspaceOnboardingPage";

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, isLoading, isReconnecting } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <LoadingState label="Checking your session..." />;
  }

  if (!user && isReconnecting) {
    return <LoadingState label="Connection problem. Reconnecting..." />;
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { user, isLoading, isReconnecting } = useAuth();

  if (isLoading) {
    return <LoadingState label="Loading Zuno..." />;
  }

  if (!user && isReconnecting) {
    return <LoadingState label="Connection problem. Reconnecting..." />;
  }

  if (user) {
    return <Navigate to="/app/dashboard" replace />;
  }

  return <>{children}</>;
}

function PublicThemeToggle() {
  const location = useLocation();
  if (location.pathname === "/" || location.pathname.startsWith("/app")) {
    return null;
  }
  return (
    <div className="auth-theme-toggle">
      <ThemeToggle />
    </div>
  );
}

export function AppRoutes() {
  return (
    <>
      <PublicThemeToggle />
      <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route
        path="/register"
        element={
          <PublicOnlyRoute>
            <RegisterPage />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/login"
        element={
          <PublicOnlyRoute>
            <LoginPage />
          </PublicOnlyRoute>
        }
      />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route
        path="/onboarding/workspace"
        element={
          <ProtectedRoute>
            <WorkspaceOnboardingPage />
          </ProtectedRoute>
        }
      />
      <Route path="/invite/:token" element={<InviteAcceptPage />} />

      <Route
        path="/app"
        element={
          <ProtectedRoute>
            <AppShell />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/app/dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="tasks" element={<TasksPage />} />
        <Route path="tasks/:taskId" element={<TaskDetailsPage />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:projectId" element={<ProjectDetailsPage />} />
        <Route path="events" element={<EventsPage />} />
        <Route path="events/:eventId" element={<EventDetailsPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="notes" element={<NotesPage />} />
        <Route path="notes/:noteId" element={<NoteDetailsPage />} />
        <Route path="team" element={<TeamPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="audit" element={<AuditHistoryPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <WorkspaceProvider>
          <AppRoutes />
        </WorkspaceProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
