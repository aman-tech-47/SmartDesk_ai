# Zuno Project Roadmap

This roadmap tracks the Zuno modernization phases. Historical functional phase plans remain in their existing documents (`PHASE_1_SUMMARY.md`, `PHASE_2_PLAN.md`, `PHASE_3_PLAN.md`, `PHASE_4_PLAN.md`, `PHASE_5_PLAN.md`) and are not overwritten here.

---

## Phase Status

| Phase | Scope | Status |
|---|---|---|
| Phase 0 | Repository audit | Complete |
| Phase 0.5 | Silent token refresh | Complete |
| Phase 1 | Zuno branding and design system | Complete |
| Phase 2 | UI/UX refinement and experience modernization | Complete (implementation, tests, documentation; pending review/merge) |
| RBAC Backend | Phase 3 RBAC backend on `feature/rbac-backend` | Complete (implementation, tests, documentation; pending review/merge) |
| Phase 3 onward | Next modernization phases | Pending |

---

## Phase 0 — Repository Audit

- **Status:** Complete
- Audited the existing application structure, routes, components, APIs, tests, and design system.
- Audit reference: `ZUNO_REPOSITORY_AUDIT.md` (untracked user file preserved in the working tree).

## Phase 0.5 — Silent Token Refresh

- **Status:** Complete
- Existing silent refresh behavior preserved and covered by tests.

## Phase 1 — Zuno Branding and Design System

- **Status:** Complete
- Official Zuno logo, blue-to-teal brand tokens, CSS variables, light/dark themes, and shared visual foundation are in place.
- Summary: `docs/PHASE_1_SUMMARY.md`.

## Phase 2 — UI/UX Refinement & Experience Modernization

- **Status:** Complete in the working tree on `feature/zuno-ui-ux-redesign`; pending user review and merge.
- Refined existing screens without rebuilding features or changing backend behavior.
- Priorities covered: dashboard, sidebar/layout, tasks, projects, calendar/events, workspace/team, notes, reports, global search, notifications, settings, forms/dialogs, responsive layouts, and accessibility.
- Added focused Phase 2 UI tests and verified frontend tests, backend tests, production build, and responsive layouts in light and dark modes.
- Full details: `docs/ZUNO_PHASE_2_UI_UX.md`.

## RBAC Backend — Phase 3 RBAC Backend

- **Status:** Complete in the working tree on `feature/rbac-backend`; pending user review and merge.
- Added the four-role permission model, workspace membership enforcement, deterministic in-app notifications, concurrency hardening, and migration validation.
- Verified backend tests, frontend tests, frontend production build, and Alembic upgrade/downgrade/re-upgrade checks.
- Full details: `docs/RBAC_BACKEND.md`.

## RBAC Frontend — Phase 4 Frontend RBAC

- **Status:** Complete in the working tree on `feature/frontend-rbac`; pending user review and merge.
- Added frontend support for four workspace roles, centralized permission checks, Viewer invitations, role-aware resource controls, and ownership transfer UI.
- Verified frontend tests (`52 passed`), backend tests (`52 passed`), frontend production build, and `git diff --check`.
- Full details: `docs/RBAC_FRONTEND.md`.

## Phase 3 Onward — Pending

- **Status:** Pending
- Future phases will be planned separately. No Phase 3+ implementation has been started in this phase.
- Workspace/RBAC behavior changes, new backend endpoints, database changes, and notification/email behavior changes remain out of scope for Phase 2.
