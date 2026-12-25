# FRONTEND PERFORMANCE REPORT — NEQTRA AI

**Date:** 2026-12-12  
**Package:** `@neqtra/web` (`apps/web`)  
**Tooling:** Vite `v6.4.6`, Rollup manualChunks + React `lazy` / `Suspense`

---

## 1. Root Cause of the Original 1,357 kB Bundle

Inspection of `apps/web/src/App.tsx` and `apps/web/vite.config.ts` revealed:
1. Zero route-level code splitting: all ~34 pages (12 public marketing pages + `HomePage` using `framer-motion`, 19 authenticated SaaS pages including `AgentSetupPage.tsx` [2,706 lines], `InboxPage.tsx` [1,553 lines], `IntegrationsHubPage.tsx` [1,340 lines], `AutomationPage.tsx` [1,231 lines], plus `recharts` analytics charts on `OverviewPage` and `AnalyticsPage`, and all 7 Super Admin pages + `AdminLayout`) were statically imported at initial boot.
2. No Rollup `manualChunks` configuration: React, React Router, Recharts/D3, Framer Motion, TanStack Query/Zustand/Zod, and Lucide Icons collapsed into a single `index.js` entry bundle.

---

## 2. Optimizations Implemented (Zero UI / Navigation Regression)

1. **Route-Level Code Splitting (`apps/web/src/App.tsx`):**
   - Added typed `lazyNamed()` wrapper and `<Suspense fallback={<PageLoader />}>` around `<Routes>`.
   - Converted all Public, Auth, Authenticated SaaS App (`AppShell` + 20 pages), and Super Admin (`AdminLayout` + 7 pages) routes to dynamic `import()` chunks while keeping identical route paths, `ProtectedRoute`, `AdminRoute`, and `ToastContainer` behavior.
2. **Deterministic Vendor Chunking (`apps/web/vite.config.ts`):**
   - Configured `build.rollupOptions.output.manualChunks`:
     - `vendor-react`: `react`, `react-dom`, `react-router*`
     - `vendor-charts`: `recharts`, `d3-*`, `victory-*` (only downloaded on chart pages)
     - `vendor-motion`: `framer-motion` (only downloaded on motion/landing pages)
     - `vendor-icons`: `lucide-react`
     - `vendor-state`: `@tanstack/*`, `zustand`, `zod`, `react-hook-form`

---

## 3. Before vs. After Production Build Measurements

Both builds executed with `tsc -b && vite build` (`2,118` → `2,119` transformed modules):

| Metric | Before Optimization (`task-1412`) | After Optimization (`task-1621`) | Change |
| :--- | :--- | :--- | :--- |
| Entry JS Chunk (`index-*.js`) | **1,357.47 kB** (`345.94 kB` gzip) | **56.89 kB** (`14.03 kB` gzip) | **-95.8% raw / -95.9% gzip** |
| Vite `> 500 kB` Chunk Warnings | **1 warning** | **0 warnings** | **Eliminated** |
| CSS Bundle | `58.59 kB` (`10.24 kB` gzip) | `58.62 kB` (`10.24 kB` gzip) | Unchanged |
| Largest Vendor Chunk | *(bundled in entry)* | `vendor-charts`: `407.27 kB` (`111.43 kB` gzip) | Lazy-loaded on demand |
| Core React Runtime Chunk | *(bundled in entry)* | `vendor-react`: `183.62 kB` (`60.45 kB` gzip) | Long-term cacheable |
| State/Validation Chunk | *(bundled in entry)* | `vendor-state`: `136.62 kB` (`39.13 kB` gzip) | Long-term cacheable |
| Largest App Route Chunk | *(bundled in entry)* | `AgentSetupPage`: `71.92 kB` (`15.72 kB` gzip) | Loaded only on `/app/agents/*` |
| Other Key App Chunks | *(bundled in entry)* | `AppShell`: `35.92 kB`, `InboxPage`: `34.56 kB`, `IntegrationsHubPage`: `32.21 kB`, `AutomationPage`: `27.62 kB`, `HomePage`: `17.39 kB` | Loaded per active route |

---

## 4. Verification

- Full `tsc -b` + `vite build` passed cleanly (`exit 0`) with 47 output assets and zero chunk-size warnings.
- `@neqtra/web` Vitest suite (`apps/web/src/web.test.ts`, 4/4 tests) passed after changes.
