# Before & After Visual QA Comparisons

All screenshots below are real Google Chrome renders stored in `docs/visual-qa/`.

## 1. AI Agents — Tablet Landscape (`1024 × 768`)
- **Before**: `../baseline/tablet-landscape/agents.png` — Tab bar + Grid/List toggle overflowed right edge by `+27px`; card `Pause` button spilled outside card border.
- **After**: `../updated/tablet-landscape/agents.png` — `0px` overflow; tab bar scrolls cleanly inside its flex container; card footer wraps cleanly inside card bounds.

## 2. Unified Inbox — Tablet Landscape (`1024 × 768`)
- **Before**: `../baseline/tablet-landscape/inbox.png` — Search input crushed to ~90px; `Pending approval` wrapped to 2 lines; `Escalated` clipped off right edge; split pane cramped to ~232px.
- **After**: `../updated/tablet-landscape/inbox.png` — Full-width search bar; zero clipped tabs; spacious Focus layout at `1024px` with Split view reserved for `1280px+`.

## 3. Unified Inbox — Mobile (`390 × 844`)
- **Before**: `../baseline/mobile/inbox.png` — Channel tabs overflowed horizontally (`438px > 390px`) and `2-way sync` collided with the `Auto-reply` switch.
- **After**: `../updated/mobile/inbox.png` — Zero collisions on Row 1; clean scrollable channel bar; full-width search and crisp thread list.
