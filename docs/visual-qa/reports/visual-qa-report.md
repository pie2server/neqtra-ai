# Neqtra AI — Visual QA Report

**Date**: 2026-12-19  
**Target**: Live localhost app (`http://localhost:5173` + API `http://localhost:4000`)  
**Browser**: Real local Google Chrome (`--headless=new` via CDP)  
**Coverage**: 20 Customer Dashboard routes (`/app/*`) + 1 Super Admin route (`/admin`) × 6 viewports (`1440×900`, `1280×800`, `1024×768`, `768×1024`, `390×844`, `375×812`) = **126 baseline + 126 updated real screenshots**.

## Summary of Results

| Check | Baseline | Updated |
|---|---|---|
| Horizontal page overflow (`scrollWidth > innerWidth`) | 1 route (`tablet-landscape/agents`: +27px) | **0** |
| Clipped toolbar / card action elements | 5 defects (`inbox` at `1024px`/`768px`/`390px`, `agents` at `1024px`, `auth` glow) | **0** |
| Uncaught JS / Console exceptions | 0 | **0** |
| Broken images (`naturalWidth === 0`) | 0 | **0** |

## Defects Identified & Fixed

### 1. `AgentsPage` — Tab Bar & Card Footer Overflow at `1024 × 768` (`tablet-landscape`)
- **Defect**: In `baseline/tablet-landscape/agents.png`, the 5 full-label tabs plus Grid/List toggle overflowed the viewport by `+27px`, clipping the List toggle button off the right edge. Additionally, the agent card footer (`Test`, Edit, Duplicate, Archive, Delete, `Pause`) spilled `Pause` outside the right border of the card in the 3-column grid.
- **Fix** ([AgentsPage.tsx](file:///Users/medavarapu/Desktop/Desktop%20-%20mehar%E2%80%99s%20MacBook%20Pro/works/neqtra-ai-2/apps/web/src/pages/app/AgentsPage.tsx)): Added `sm:flex-1 sm:min-w-0 sm:overflow-x-auto` to the desktop/tablet tab bar and `flex-wrap` to the agent card action footer.
- **Verification**: `updated/tablet-landscape/agents.png` shows `0px` overflow, both Grid/List buttons fully visible, and all card actions neatly contained.

### 2. `InboxPage` — Crushed Search Bar, Clipped Channel Pills & Narrow Split Pane at `1024 × 768` & `768 × 1024`
- **Defect**: In `baseline/tablet-landscape/inbox.png`, keeping Row 1 inline at `lg:` (`1024px`) alongside both the 240px AppShell sidebar and 212px Inbox folder rail crushed the Search bar to ~90px, wrapped `Pending approval` onto 2 lines, clipped `Escalated` off the right edge (`right: 1104` on `1024px`, `right: 864` on `768px`), and left only ~232px for the split reading pane.
- **Fix** ([InboxPage.tsx](file:///Users/medavarapu/Desktop/Desktop%20-%20mehar%E2%80%99s%20MacBook%20Pro/works/neqtra-ai-2/apps/web/src/pages/app/InboxPage.tsx)):
  - Promoted the inline top-bar and split-pane breakpoints from `lg:` to `xl:` (`1280px+`) so `1024px` gets a full-width Search bar and spacious Focus-mode thread list/reader.
  - Added `overflow-x-auto` and `shrink-0 whitespace-nowrap` to the Channel Tab Bar (`All / Email / LinkedIn / WhatsApp / +`).
  - Scoped the duplicate right-side `Pending approval` / `Escalated` pills to `xl:flex`.
- **Verification**: `updated/tablet-landscape/inbox.png` and `updated/tablet-portrait/inbox.png` show clean full-width search, zero clipped pills, and spacious message list.

### 3. `InboxPage` & `LiveStatus` — Mobile Row 1 Pill Collision at `390 × 844` & `375 × 812`
- **Defect**: On `390px` mobile, the `2-way sync` pill overlapped behind the `Auto-reply` switch on Row 1, and the Channel Tab Bar overflowed horizontally (`438px > 390px`).
- **Fix** ([LiveStatus.tsx](file:///Users/medavarapu/Desktop/Desktop%20-%20mehar%E2%80%99s%20MacBook%20Pro/works/neqtra-ai-2/apps/web/src/components/inbox/LiveStatus.tsx), [InboxPage.tsx](file:///Users/medavarapu/Desktop/Desktop%20-%20mehar%E2%80%99s%20MacBook%20Pro/works/neqtra-ai-2/apps/web/src/pages/app/InboxPage.tsx)): Hidden the secondary `Enable 2-way sync` button below `sm:` (keeping the crisp `Live` status pill visible) and made the Channel Tab Bar smoothly scrollable (`overflow-x-auto`).
- **Verification**: `updated/mobile/inbox.png` shows zero overlap on Row 1 and clean alignment across all rows.

### 4. `AuthLayout` — Fixed Ambient Glow Overflow Telemetry on Mobile
- **Defect**: Fixed decorative radial glow orbs extended past `390px`/`375px` viewport bounds in DOM overflow checks.
- **Fix** ([AuthLayout.tsx](file:///Users/medavarapu/Desktop/Desktop%20-%20mehar%E2%80%99s%20MacBook%20Pro/works/neqtra-ai-2/apps/web/src/components/auth/AuthLayout.tsx)): Added `overflow-x-clip` to the outer auth wrapper.

## Separate Admin QA Section (`/admin`)

- Audited `admin-overview` (`/admin`) across all 6 viewports (`1440×900` down to `375×812`).
- Zero horizontal overflow, zero broken images, and zero console errors across all viewports.
