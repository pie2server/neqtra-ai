# Neqtra AI — Visual QA & Screenshot Library

This directory maintains real-browser screenshots, route inventories, automated DOM/overflow checks, and visual QA reports for the running Neqtra AI application (`http://localhost:5173` + API `http://localhost:4000`).

## Directory Structure

- `README.md` — Overview and capture methodology
- `inventory.md` — Complete discovered route inventory (customer dashboard vs. admin)
- `baseline/<viewport>/` — Real Chrome screenshots captured before visual QA fixes
- `updated/<viewport>/` — Real Chrome screenshots captured after visual QA fixes
- `comparisons/` — Side-by-side before/after notes and diffs
- `reports/` — Detailed Visual QA audit reports and automated DOM telemetry JSON

## Viewport Matrix

| Folder | Device | Dimensions |
|---|---|---|
| `desktop` | Desktop | 1440 × 900 |
| `laptop` | Laptop | 1280 × 800 |
| `tablet-landscape` | Tablet landscape | 1024 × 768 |
| `tablet-portrait` | Tablet portrait | 768 × 1024 |
| `mobile` | Mobile | 390 × 844 |
| `small-mobile` | Small mobile | 375 × 812 |

## Browser Engine

- **Browser**: Local Google Chrome (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`) in `--headless=new` mode driven directly via Chrome DevTools Protocol (CDP).
- **Auth Account**: Authorized local dev/QA account (`admin@neqtra.ai`).
