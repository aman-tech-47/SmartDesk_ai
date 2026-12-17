# Zuno Sidebar Layout Fixes

## Problems identified

1. The collapse/expand button sat inside the sidebar header, directly beside the Zuno logo, instead of on the sidebar's right boundary.
2. The whole page scrolled vertically. The sidebar was in the normal document flow, so its top and collapse button moved off-screen while scrolling long pages.

## Root causes

- `.sidebar-toggle` was a normal flex child inside `.sidebar-header`, with `margin-left: auto` beside the logo.
- `.app-shell` only had `min-height: 100vh`, and `.app-main` had no scroll container. The document (`body`) owned vertical scrolling, so the sidebar moved with the page.
- The topbar and sidebar header could shrink as flex children after the shell became a fixed-height flex container. `flex-shrink: 0` was added to keep both at 60px (the existing `--topbar-height` token).

## Files changed

- `frontend/src/styles/global.css`
- `frontend/src/test/SidebarLayoutFixes.test.tsx` (new, CSS regression checks)
- `docs/ZUNO_SIDEBAR_LAYOUT_FIXES.md` (new)

No component markup, routes, labels, logo assets, theme tokens, APIs, or backend files changed.

## Implementation details

### 1. Collapse/expand button at the sidebar edge

- `.sidebar` is now `position: relative`.
- `.sidebar .sidebar-toggle` is absolutely positioned at `top: 138px` and `right: -15px`, so the 30px button is centered on the sidebar's right border.
- Collapsed state: `.sidebar.collapsed .sidebar-toggle` is 28px with `right: -14px`, still centered on the collapsed border.
- The button uses existing surface, border, brand, shadow and focus tokens, with a circular border and hover state.
- Expanded and collapsed header alignment was adjusted so the logo stays cleanly aligned: expanded logo stays left, collapsed logo is centered.
- The button remains in `.sidebar-header` in the DOM, so existing keyboard order, accessible labels and tests stay intact. It is hidden on mobile (`<= 860px`) as before, where the close button is used inside the drawer.

### 2. Fixed sidebar with independent main-content scrolling

- `.app-shell` uses `height: 100vh; height: 100dvh; overflow: hidden;` as a flex container.
- `.sidebar` uses `height: 100%; min-height: 0;`.
- `.sidebar-nav` uses `flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain;`, so navigation scrolls internally only when needed while the header and edge toggle stay fixed.
- `.app-main` uses `height: 100%; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain;`. Main content, including the sticky topbar, scrolls in this single container. The body does not scroll.
- `.topbar` and `.sidebar-header` use `flex-shrink: 0` to keep their 60px height.
- Existing mobile drawer rules (`position: fixed; top: 0; bottom: 0; transform`) are preserved. The body/sidebar wrapper does not introduce a new scroll container or scroll listener.

## Responsive testing results

Verified with a temporary mock API, Vite dev server and headless Chrome (all temporary files and processes removed after testing). No browser console errors occurred.

Desktop (1440px, 900px high):

- Expanded sidebar: sidebar stays at `y = 0`, height `900` while `.app-main` scrolls from `0` to `331`; topbar stays at `y = 0`, height `60`; toggle stays at `x = 228..258` around the 244px sidebar border (`y = 138`).
- Collapsed sidebar: sidebar width `80`; toggle stays centered on the border at `x = 65..93`; logo mark is centered; expand still works.
- Dashboard, Tasks and Projects long pages: main content scrolls independently; sidebar, logo and toggle stay stationary.
- Dark theme: toggle, logo and surfaces use existing dark tokens; layout behavior is unchanged.

Additional widths and short viewports:

- 1024px: desktop sidebar + edge toggle, no horizontal overflow.
- 768px: mobile drawer opens from the left, backdrop visible, drawer height matches viewport; no horizontal overflow.
- 390px, 360px, 320px: mobile drawer opens/closes, backdrop visible, drawer width 244px, no horizontal overflow; dashboard layout remains usable.
- Short viewport (1440x480 and 360x480): sidebar nav overflows internally (`scrollHeight 543`, `clientHeight 420`) and scrolls while the header, toggle and topbar stay fixed; no horizontal overflow.
- Document scroll width equals viewport width at every tested width.

## Test and build results

- `cd frontend && npm test`: **11 files / 41 tests passed** (35 existing, 4 Phase 2, 2 new sidebar layout CSS regression tests). The pre-existing jsdom `Error: Not implemented: navigation (except hash changes)` warning from the Reports CSV test still appears in stderr.
- `cd frontend && npm run build`: passed (TypeScript build + Vite production build).
- `git diff --check`: clean.

## Known limitations / behavior notes

- On page-level scroll, the main-content scrollbar is outside the topbar and sidebar, inside `.app-main`. The topbar remains sticky and aligned with the content width.
- Sidebar navigation shows a native vertical scrollbar only when its content exceeds the viewport height.
- The collapse toggle is hidden at `<= 860px` by existing responsive behavior; mobile users use the drawer close button.
- No new backend or functional changes were made.
