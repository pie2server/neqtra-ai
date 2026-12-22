# Admin architecture

How the admin area is built, who can get in, and what to fix before the app goes online. For the
list of API calls, see [ADMIN_API_DOCUMENTATION.md](./ADMIN_API_DOCUMENTATION.md).

## Overview

The admin area is part of the normal Neqtra app. It has no separate server, login or database: it is
a set of extra pages in the web app and one protected group of API paths.

```mermaid
flowchart LR
  B[Admin's browser] -->|/admin page| W[Web app<br/>port 5173]
  W -->|access token| G1{requireAuth<br/>logged in?}
  G1 -->|no| E1[401]
  G1 -->|yes| G2{requirePlatformAdmin<br/>admin?}
  G2 -->|no| E2[403]
  G2 -->|yes| R[adminRouter<br/>port 4000]
  R --> D[(PostgreSQL)]
```

## Two kinds of rights

| | Platform admin | Business role |
|---|---|---|
| Stored in | `User.isPlatformAdmin` | `OrganizationMember.role` |
| Covers | The whole platform | One business |
| Given by | Changing the database directly | Signing up, or an invite from the Team page |
| Example | The owner of Neqtra | `ORG_OWNER` of a customer |

The owner of a business is not a platform admin, and inviting someone to a team never makes them one.

**A platform admin can't read customers' leads, contacts or messages.** Outside `/admin`, an admin has
only the rights of their own business roles. The admin area shows names, plans, totals and delivery
problems, but not message text.

What an admin may do is listed in `User.adminPermissions`: `*` means everything, and a name such as
`admin:billing:read` opens one part. Admins from before this list existed have `*`.

Opening the app as a customer ("impersonation") exists in the API but is switched off, and the page
has no button for it. It works only with `ADMIN_IMPERSONATION_ENABLED=true`. Leave that unset.

## Main parts

| Part | File | Job |
|---|---|---|
| Page guard | `apps/web/src/App.tsx` (`AdminRoute`) | Loads the latest rights, then shows the page or "no admin access" |
| Frame | `apps/web/src/layouts/AdminLayout.tsx` | Menu, quick jump, My workspace, Log out |
| Pages | `apps/web/src/pages/admin/` | Customers, users, plans, AI, operations, security, website and app design |
| Session | `apps/web/src/hooks/useSession.ts` | Refreshes the saved profile; logs out |
| API guards | `apps/api/src/middleware/auth.ts` | `requireAuth`, `requirePlatformAdmin`, `requireTenantContext` |
| API | `apps/api/src/modules/admin/` | All `/api/v1/admin` paths, each with the right it needs |
| Tests | `apps/api/src/stage6.test.ts`, `admin-*.test.ts`, `super-admin-*.test.ts` | Keeps others out; every admin action |

The page guard is only for convenience. The API guards are what protect the data.

## Opening the admin page

1. Someone who isn't logged in goes to the login page and comes back to `/admin` afterwards.
2. `AdminRoute` asks the server for the profile (`GET /auth/me`). The copy saved in the browser can be
   older than the person's current rights.
3. An admin sees the page. Anyone else sees "This account has no admin access".
4. For every API request, `requireAuth` reads `isPlatformAdmin` from the database again. Rights that
   were removed stop working on the next request, even if the token is still valid.

Live updates are the exception: `lib/realtime.ts` trusts the right written in the token, so a removed
admin can still start a live connection until that token runs out (15 minutes).

## Suspending a customer

```mermaid
sequenceDiagram
  actor A as Admin
  participant P as Admin page
  participant API
  participant DB as Database
  A->>P: Suspend, then type the customer's short name to confirm
  P->>API: POST /tenants/:id/suspend
  API->>DB: Already suspended, or the admin's own business?
  API->>DB: Set status to SUSPENDED
  API->>DB: Audit log: reason and previous status
  API-->>P: Updated customer
  Note over API,DB: Workspace requests and API keys get 403, and mailbox sync, reminders and booking pages stop
  A->>P: Reactivate
  P->>API: POST /tenants/:id/reactivate
  API->>DB: Read the previous status from the audit log
  API->>DB: Restore it, so a trial stays a trial
```

Nothing is deleted. The previous status is kept only in the audit log, so without that entry the
customer comes back as `ACTIVE`. The status and the log entry are saved in two steps, not one.

## Data used

| Table | Used for |
|---|---|
| `User` | The admin right; user total |
| `Organization` | Customers and their status |
| `Subscription`, `Plan` | Plans and income totals |
| `AIUsageRecord`, `WorkflowExecution` | AI cost and workflow totals |
| `AuditLog` | Who suspended or reactivated whom, and why |
| `FeatureFlag` | Switches parts of the app on or off, for everyone or one customer |

## To fix before going online

| Priority | Gap | Suggested fix |
|---|---|---|
| High | Admin login needs only a password | Add a second step, such as a code from a phone app |
| High | Stripe and Razorpay need their webhook secrets, or payments are not recorded | Set `STRIPE_WEBHOOK_SECRET` and `RAZORPAY_WEBHOOK_SECRET` |
