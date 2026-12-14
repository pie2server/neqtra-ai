# DESIGN_SYSTEM.md — Visual Tokens & UI Architecture

All design tokens are centralized in:
- `apps/web/index.html` (Google Fonts stylesheet)
- `apps/web/tailwind.config.js`
- `apps/web/src/styles/tokens.css`
- `apps/web/src/index.css`

---

## 1. Typography

| Role | Family | Weights | CSS Utility / Variable |
| :--- | :--- | :--- | :--- |
| Public Marketing Sans | `DM Sans` | 400, 500, 600, 700 | `font-marketing` |
| Editorial Display Serif | `Gloock` | 400 | `font-editorial` |
| App Interface Sans | `Inter` | 400, 500, 600, 700 | `font-sans` (default body) |
| Dashboard KPI Serif | `Newsreader` | 500, 600 | `font-serif` / `.kpi-serif` |
| Code, Keys & Timestamps | `JetBrains Mono` | 400, 500 | `font-mono` |

---

## 2. Color Palette & Surfaces

| Token / Usage | Hex / HSL Value | Purpose |
| :--- | :--- | :--- |
| Page Canvas | `#FFFFFF` (`--background: 0 0% 100%`) | Primary content surface |
| Sidebar / Warm Card Surface | `#FAF8F5` (`--sidebar-bg: 36 33% 97%`) | Authenticated sidebar & light warm callout panels |
| Primary Ink / Primary CTA | `#141414` / `#111111` | Primary text, dark pill buttons (`.uf-btn-primary`) |
| Muted Body Text | `#666666` / `#4B5563` | Secondary descriptions & labels |
| Hairline Border | `#E5E5E5` / `#E6E6E6` | Cards, inputs, dividers, header border |
| Brand Green Accent | `#17823E` | Focus rings, switch active state, checkmarks, active accents |
| Bright Status Highlight | `#26D968` | Brand wordmark accent & bright live status dot |
| Semantic Status | Emerald / Amber / Rose | Success (`APPROVED`/`CONNECTED`), Warning (`PENDING`/`NO_SHOW`), Danger (`ERROR`/`FAILED`) |

---

## 3. Core Component Primitives (`apps/web/src/components/ui/`)

- **`Button.tsx`**: Primary (`#141414` solid), secondary (`#FFFFFF` bordered), subtle/ghost, and size tokens matching `.uf-btn-primary` / `.uf-btn-secondary` rounded pills on marketing pages and crisp compact buttons inside `/app/*`.
- **`Input.tsx`**: Light-surface inputs with subtle borders, labels, validation hints, and `#17823E` focus styling.
- **`Primitives.tsx`**:
  - `Card`: `#FFFFFF` surface, `1px solid #E5E5E5`, `rounded-xl`, subtle card shadow.
  - `Badge`: Pill status tags (`neutral`, `success`, `warning`, `danger`, `brand`).
  - `Switch`: Accessible `role="switch"` toggle (`#17823E` active).
  - `Tabs`: Segmented pill tab strip with optional item icons and live count badges.
  - `EmptyState` & `Skeleton`: Consistent empty states with setup actions and pulse loading placeholders.
- **`Modal.tsx` & `Drawer.tsx`**: Body-portaled (`createPortal`) overlays at `z-[60]` with `role="dialog"`, `aria-modal="true"`, Escape close, header/footer slots, and responsive padding.
- **`Popover.tsx`**: Click-outside & Escape-aware anchored dropdown menu (`w-72` / custom width).
- **`ProviderIcon.tsx`**: Uniform SVG provider mark registry including custom vector marks for `heyreach`, `expandi`, `aimfox`, `getsales`, `close`, `attio`, `gohighlevel`, `firecrawl`, `airscale`, `prospeo`, `apollo`, plus core email/calendar/CRM/Slack providers. No emoji substitutes are used for UI icons.
