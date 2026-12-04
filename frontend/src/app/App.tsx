import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./AuthContext";
import { WorkspaceProvider } from "./WorkspaceContext";
import { AppShell } from "../components/layout/AppShell";
import { LoadingState } from "../components/ui/LoadingState";
import { LandingPage } from "../features/auth/LandingPage";
import { LoginPage } from "../features/auth/LoginPage";
import { RegisterPage } from "../features/auth/RegisterPage";
import { ComingNextPage } from "../features/common/ComingNextPage";
import { NotFoundPage } from "../features/common/NotFoundPage";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { ProfilePage } from "../features/settings/ProfilePage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { TeamPage } from "../features/team/TeamPage";
import { WorkspaceOnboardingPage } from "../features/workspaces/WorkspaceOnboardingPage";

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <LoadingState label="Checking your session..." />;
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
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <LoadingState label="Loading SmartDesk..." />;
  }

  if (user) {
    return <Navigate to="/app/dashboard" replace />;
  }

  return <>{children}</>;
}

export function AppRoutes() {
  return (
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
      <Route
        path="/onboarding/workspace"
        element={
          <ProtectedRoute>
            <WorkspaceOnboardingPage />
          </ProtectedRoute>
        }
      />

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
        <Route
          path="tasks"
          element={
            <ComingNextPage
              title="My Tasks"
              description="Manage tasks, statuses, priorities, due dates, and assignees."
              phase="Phase 2"
            />
          }
        />
        <Route
          path="projects"
          element={
            <ComingNextPage
              title="Projects"
              description="Organize related tasks under shared project goals and track progress."
              phase="Phase 3"
            />
          }
        />
        <Route
          path="events"
          element={
            <ComingNextPage
              title="Events"
              description="Plan scheduled events with timezone support and preparation checklists."
              phase="Phase 3"
            />
          }
        />
        <Route
          path="calendar"
          element={
            <ComingNextPage
              title="Calendar"
              description="View dated tasks and events across month, week, and list views."
              phase="Phase 4"
            />
          }
        />
        <Route
          path="notes"
          element={
            <ComingNextPage
              title="Notes"
              description="Capture workspace, project, and event notes in one place."
              phase="Phase 4"
            />
          }
        />
        <Route path="team" element={<TeamPage />} />
        <Route
          path="notifications"
          element={
            <ComingNextPage
              title="Notifications"
              description="Stay updated on task assignments, due dates, and workspace changes."
              phase="Phase 4"
            />
          }
        />
        <Route
          path="reports"
          element={
            <ComingNextPage
              title="Reports"
              description="View task completion summaries, overdue items, and project progress."
              phase="Phase 5"
            />
          }
        />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <WorkspaceProvider>
        <AppRoutes />
      </WorkspaceProvider>
    </AuthProvider>
  );
}

export default App;
