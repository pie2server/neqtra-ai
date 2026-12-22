# Admin API

The admin API is for the owner of the whole Neqtra platform. It shows every customer ("tenant"),
suspends and reactivates them, and manages plans and feature flags.

- **Base address:** `http://localhost:4000/api/v1/admin` (on your own computer)
- **Admin page:** `http://localhost:5173/admin` uses this same API
- **Code:** `apps/api/src/modules/admin/admin.routes.ts`

## Quick list

| Method | Path | What it does |
|---|---|---|
| GET | `/overview` | Totals for customers, users, income and AI use |
| GET | `/tenants` | Newest 100 customers, with their plan |
| POST | `/tenants/:id/suspend` | Block a customer |
| POST | `/tenants/:id/reactivate` | Unblock a customer |
| GET | `/plans` | All plans, cheapest first |
| POST | `/plans` | Add a plan |
| GET | `/audit-logs` | Newest 100 recorded actions |
| GET | `/feature-flags` | All feature flags |
| POST | `/feature-flags` | Add or change a feature flag |
| GET | `/system-health` | Database and server status |

## Who can use it

The account needs `isPlatformAdmin = true` in the database. Being the owner of a business is not
enough. The right is checked in the database on every request, so removing it works immediately.

There is no page or API call that makes someone an admin. It is set directly in the database.

## Logging in

Use the normal login, then send the `accessToken` with every admin request.

```bash
curl -X POST http://localhost:4000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"YOUR_PASSWORD"}'
```

```json
{
  "success": true,
  "data": {
    "user": { "id": "…", "email": "admin@example.com", "isPlatformAdmin": true, "organizations": [] },
    "accessToken": "eyJ…",
    "refreshToken": "eyJ…"
  }
}
```

```bash
TOKEN="paste the accessToken here"
curl http://localhost:4000/api/v1/admin/overview -H "Authorization: Bearer $TOKEN"
```

- The access token lasts 15 minutes and the refresh token 7 days (`JWT_ACCESS_EXPIRES_IN`,
  `JWT_REFRESH_EXPIRES_IN`).
- To get new tokens: `POST /api/v1/auth/refresh` with `{"refreshToken":"…"}`. Each refresh token
  works once; keep the new one from the answer.
- `/api/v1/auth/*` allows 60 requests per 15 minutes from one address. Admin paths have no limit.
- Treat both tokens like passwords. Never put them in a chat, a screenshot or the code.

## Answers and errors

Success: `{ "success": true, "data": … }`

Error:

```json
{ "success": false, "error": { "code": "FORBIDDEN", "message": "Platform Super Admin access required" } }
```

| Status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A field is missing or wrong; `error.details` names it |
| 401 | `UNAUTHORIZED` | No token, or it has run out |
| 403 | `FORBIDDEN` | Logged in, but not an admin |
| 404 | `NOT_FOUND` | No customer with this id |
| 409 | `CONFLICT` | Not possible now, e.g. already suspended |
| 500 | `INTERNAL_SERVER_ERROR` | Unexpected problem; see the server log |

## Endpoints

### GET /overview

```json
{
  "success": true,
  "data": {
    "totalTenants": 12, "activeTenants": 4, "payingTenants": 3, "trialTenants": 7,
    "suspendedTenants": 1, "totalUsers": 20,
    "mrrCents": 14700, "arrCents": 176400,
    "aiRequests": 614, "estimatedAiCostUsd": 0.0928, "workflowExecutions": 0
  }
}
```

Money is in cents: `14700` is $147.00. `mrrCents` adds up the monthly price of every active
subscription, and `arrCents` is that times 12. Someone who pays yearly is also counted at the
monthly price, so treat both as estimates.

### GET /tenants

Returns the newest 100 customers; there are no further pages. Each one has `id`, `name`, `slug`,
`status`, `billingEmail`, `createdAt`, `subscription` (with its `plan`) and
`_count` (`members`, `workspaces`).

`status` is `ACTIVE`, `TRIAL`, `SUSPENDED` or `CANCELLED`.

### POST /tenants/:id/suspend

| Field | Required | Rule |
|---|---|---|
| `reason` | Yes | 3 to 500 characters |

```bash
curl -X POST http://localhost:4000/api/v1/admin/tenants/CUSTOMER_ID/suspend \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"reason":"Unpaid invoice"}'
```

Returns the customer with `"status": "SUSPENDED"`. No data is deleted. Their workspace is blocked
and their mailbox stops syncing, but they can still log in. The reason is kept in the audit log.

`409` if they are already suspended, or if it is your own business.

### POST /tenants/:id/reactivate

No body. Puts the customer back to the status they had before, so a trial stays a trial.
`409` if they are not suspended.

### GET /plans

Every plan, cheapest first, with prices in cents, limits and `features`.

### POST /plans

| Field | Required | Rule | If left out |
|---|---|---|---|
| `code` | Yes | 2 to 40 characters, not used before | |
| `name` | Yes | 2 to 80 characters | |
| `monthlyPriceCents` | Yes | Whole number, 0 or more | |
| `yearlyPriceCents` | Yes | Whole number, 0 or more | |
| `description` | No | Text | empty |
| `maxUsers` | No | 1 or more | 10 |
| `maxWorkspaces` | No | 1 or more | 3 |
| `maxAgents` | No | 1 or more | 5 |
| `maxActiveWorkflows` | No | 1 or more | 20 |
| `monthlyExecutions` | No | 100 or more | 5000 |
| `monthlyAiCredits` | No | 100 or more | 5000 |
| `features` | No | Object | `{}` |

Answers with `201` and the new plan. The plan is not created in Stripe or Razorpay, and there is no
admin call to change or delete a plan.

### GET /audit-logs

Returns the newest 100 entries, each with `action`, `resource`, `details`, `createdAt`, the `user`
(email and name) and the `organization` (name). Admin actions appear as `TENANT_SUSPENDED` and
`TENANT_REACTIVATED`.

### GET /feature-flags

All flags, sorted by `key`.

### POST /feature-flags

| Field | Required | Rule |
|---|---|---|
| `key` | Yes | 2 to 80 characters |
| `enabled` | Yes | `true` or `false` |
| `description` | No | Text |

Changes the platform-wide flag with this key, or adds it.

### GET /system-health

```json
{
  "success": true,
  "data": {
    "status": "healthy",
    "database": { "status": "connected", "latencyMs": 2 },
    "process": { "uptimeSec": 5, "rssMb": 99, "heapUsedMb": 32, "nodeVersion": "v22.21.1" },
    "timestamp": "2026-12-18T15:18:24.491Z"
  }
}
```

If the database is down, this answers with an error instead.

## Known limits

- **Only the main paths are described here.** The admin area has many more, for users, plans, AI,
  operations and design. They are in `apps/api/src/modules/admin/`.
- **Admins can't open customers' leads, contacts or messages.** Such requests get a 403. See
  [ADMIN_ARCHITECTURE.md](./ADMIN_ARCHITECTURE.md).
