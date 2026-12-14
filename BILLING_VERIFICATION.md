# BILLING_VERIFICATION.md — Stripe & Razorpay Audit & Test Evidence

Implemented in `apps/api/src/modules/billing/billing.routes.ts`.

---

## 1. Security & Entitlement Integrity

- **Cryptographic Signature Verification**:
  - `POST /api/v1/billing/webhooks/stripe` verifies `stripe-signature` (`t=<ts>,v1=<hmac>`) using `crypto.timingSafeEqual` over HMAC-SHA256 (`STRIPE_WEBHOOK_SECRET`). Rejects missing/invalid signatures with `401 INVALID_STRIPE_SIGNATURE`.
  - `POST /api/v1/billing/webhooks/razorpay` verifies `x-razorpay-signature` using `crypto.timingSafeEqual` (`RAZORPAY_WEBHOOK_SECRET`). Rejects invalid signatures with `401 INVALID_RAZORPAY_SIGNATURE`.
- **Idempotency & Replay Safety**:
  - Every verified webhook event is persisted in `BillingWebhookEvent` keyed by `@unique externalEventId`. Replayed webhooks return HTTP `200` `{ duplicate: true }` without double-crediting subscriptions or duplicating invoices/transactions.
- **No Frontend Plan Spoofing & No Fake Checkout**:
  - `POST /api/v1/billing/checkout` strictly requires `STRIPE_SECRET_KEY` (calls real `https://api.stripe.com/v1/checkout/sessions`) or `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET` (calls real `https://api.razorpay.com/v1/orders`). When unconfigured, it returns `422 BILLING_PROVIDER_NOT_CONFIGURED` rather than simulating success.
- **Usage Limits & Entitlements (`GET /api/v1/billing/entitlements`)**:
  - Computes real server-side subscription status, remaining credits (`creditsRemaining`), `Plan` limits (`maxUsers`, `maxWorkspaces`, `maxAgents`, `maxActiveWorkflows`, `monthlyAiCredits`), and live database resource counts (`members`, `workspaces`, `agents`, `workflows`).
- **Failed Payments & Refunds**:
  - `invoice.payment_failed` / `payment.failed` moves `Subscription.status` -> `PAST_DUE` and sets `gracePeriodEndsAt`.
  - `charge.refunded` / `refund.processed` updates matching `PaymentTransaction.status` -> `REFUNDED` and writes a `BILLING_PAYMENT_REFUNDED` audit log entry.

---

## 2. Verification Evidence

| Check | Status | Evidence |
| :--- | :--- | :--- |
| Stripe signed payment (`invoice.paid`), duplicate event prevention & `Invoice`/`PaymentTransaction` persistence | **VERIFIED** | `stage6.test.ts` + `continuation-80pct.test.ts` |
| Stripe refund (`charge.refunded`) updates `PaymentTransaction` to `REFUNDED` | **VERIFIED** | `continuation-80pct.test.ts` (`Prompt 5` case) |
| Server-side plan quota & entitlement inspection (`GET /billing/entitlements`) | **VERIFIED** | `continuation-80pct.test.ts` (`Prompt 5` case) |
| Checkout rejection when Stripe/Razorpay env keys unset (`422`) | **VERIFIED** | `billing.routes.ts` + `stage6.test.ts` |
| Live Stripe Checkout / Razorpay Order HTTP call with merchant keys | **BLOCKED_BY_EXTERNAL_CREDENTIALS** | Pending live merchant test/prod keys (`STRIPE_SECRET_KEY`, `RAZORPAY_KEY_*`) |
