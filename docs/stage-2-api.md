# Neqtra AI — Stage 2 REST API Reference

Base path: `/api/v1` · Public API docs: `/docs.html`  
All tenant endpoints require `Authorization: Bearer <token>` and `X-Organization-Id` (plus optional `X-Workspace-Id`).

## Contacts
- `GET /contacts` — List/search/paginate contacts
- `POST /contacts` — Create contact (409 on workspace duplicate email)
- `GET /contacts/:id` — Contact detail with leads, conversations, and timeline
- `PATCH /contacts/:id` — Update contact
- `DELETE /contacts/:id` — Soft-delete contact
- `POST /contacts/import` — CSV import with duplicate skip count
- `GET /contacts/export` — CSV export

## Leads CRM
- `GET /leads` — Search, filter, sort, paginate leads
- `POST /leads` — Create lead (auto-links/creates contact + default pipeline stage)
- `GET /leads/:id` — Comprehensive lead profile
- `PATCH /leads/:id` — Update lead fields, stage, owner, or nested contact info
- `DELETE /leads/:id` — Soft-delete/archive lead
- `POST /leads/bulk` — Bulk owner assignment or status update
- `POST /leads/import` & `GET /leads/export` — CSV import/export
- `GET /leads/duplicates` & `POST /leads/merge` — Duplicate detection & audited merge
- `GET/POST /leads/custom-fields` & `POST /leads/:id/notes`

## Sales Pipelines
- `GET /pipelines` — Pipelines with stages, lead counts, total value, and weighted expected revenue
- `POST /pipelines` — Create custom pipeline
- `POST /pipelines/:id/stages` — Add custom stage with probability
- `POST /pipelines/move-lead` — Transaction-safe stage transition + activity event + SSE broadcast

## Unified Inbox
- `GET /conversations` — Semantic views (`all`, `unread`, `assigned_to_me`, `unassigned`, `interested`, `not_interested`, `follow_up`, `archived`) + search & filters
- `GET /conversations/channels-status` — Real provider connection status per channel
- `POST /conversations` — Create conversation
- `GET /conversations/:id` — Full thread, messages, notes, tags, assignments, timeline, AI Stage 3 preview status
- `POST /conversations/:id/messages` — Send via channel adapter (`422` if disconnected) or ingest inbound with idempotency & external ID dedup
- `POST /conversations/:id/notes` — Add internal note
- `POST /conversations/:id/assign` — Assign/transfer with audit history
- `PATCH /conversations/:id` — Update lifecycle status, read/unread, tags, priority

## Team & Real-Time Events
- `GET /team` — Members with live workload counts + pending invitations
- `POST /team/invitations`, `POST /team/invitations/accept`, `DELETE /team/invitations/:id`
- `PATCH /team/members/:memberId`, `DELETE /team/members/:memberId`
- `GET /events/stream` — Authenticated, tenant-isolated Server-Sent Events stream
