# NEQTRA AI — BILLING SECURITY REMEDIATION REPORT (PHASE 2)

> **Date:** 2026-12-12  
> **Scope:** Removal of hardcoded webhook fallback secrets, raw HTTP request body capture, official Stripe SDK webhook verification, Razorpay raw-body HMAC verification, persistent event idempotency, and complete subscription lifecycle handling.

---

## 1. Vulnerabilities Remediated

| Finding Before Fix | Location | Risk | Fix Implemented |
| :--- | :--- | :--- | :--- |
| Hardcoded `'whsec_test_stripe_secret'` and `'whsec_test_razorpay_secret'` fallbacks | `apps/api/src/modules/billing/billing.routes.ts:193, 234` | Unconfigured servers accepted forged webhook events signed with publicly readable fallback strings | Removed all fallback strings; `POST /webhooks/stripe` and `/webhooks/razorpay` now fail closed with HTTP `503` (`STRIPE_WEBHOOK_SECRET_MISSING` / `RAZORPAY_WEBHOOK_SECRET_MISSING`) when unset |
| Signatures computed over re-serialized `JSON.stringify(req.body)` | `apps/api/src/app.ts:56`, `billing.routes.ts:195, 236` | Any whitespace/key-order difference from vendor HTTP payloads broke real webhook verification or allowed parser discrepancies | Added `verify` hook to `express.json` preserving wire bytes in `req.rawBody` (`Buffer`); verified strictly against `req.rawBody` |
| Custom manual HMAC parser instead of official Stripe SDK | `apps/api/src/modules/billing/billing.routes.ts:28-43`, `apps/api/package.json` | Subtle timestamp/scheme/signature-list mismatches with Stripe headers | Installed `stripe` (`^23.3.0`) and switched to official `stripe.webhooks.constructEvent(rawBuffer, sig, secret)` |
| Missing lifecycle transitions (`renewal`, `cancellation`, `payment failure` ledger) | `billing.routes.ts:81-185` | Subscription cancellations (`customer.subscription.deleted`, `subscription.cancelled`), renewals (`invoice.payment_succeeded`, `subscription.charged`), and failed payment logs were omitted | Added complete transactional transitions across `ACTIVE`, `PAST_DUE`, `CANCELLED`, `PAID`/`FAILED`/`REFUNDED` invoices/transactions, plus `externalSubId` lookup fallback |

---

## 2. Lifecycle Events Supported (`processVerifiedBillingEvent`)

- **Activation & Renewal:** `invoice.paid`, `invoice.payment_succeeded`, `checkout.session.completed`, `subscription.activated`, `subscription.charged`, `payment.captured`, `customer.subscription.created`, `customer.subscription.updated` → activates `Subscription`, links `externalSubId`/`externalCustomerId`, sets period window, resets `creditsRemaining` on plan assignment or renewal invoice, upserts `PaymentTransaction` & `Invoice` (`PAID`).
- **Cancellation:** `customer.subscription.deleted`, `subscription.cancelled`, `subscription.completed`, `subscription.halted` → updates `Subscription.status = 'CANCELLED'`, sets `cancelledAt`, records `BILLING_SUBSCRIPTION_CANCELLED` audit log.
- **Payment Failure:** `invoice.payment_failed`, `payment.failed` → sets `Subscription.status = 'PAST_DUE'` with 7-day `gracePeriodEndsAt`, records `PaymentTransaction` (`FAILED`), logs `BILLING_PAYMENT_FAILED`.
- **Refunds:** `charge.refunded`, `refund.processed`, `payment.refunded` → marks matching `PaymentTransaction` & `Invoice` `REFUNDED`, logs `BILLING_PAYMENT_REFUNDED`.
- **Idempotency & Replay Safety:** `BillingWebhookEvent` enforces `@unique externalEventId` (handling PostgreSQL `P2002` race collisions gracefully so concurrent duplicates also return `200 { duplicate: true }` without double-crediting). Missing Razorpay `x-razorpay-event-id` derives deterministic SHA-256 hash of `rawBuffer`.

---

## 3. Required Production Environment Variables

Deployments MUST configure (without committing secrets to Git):
- `STRIPE_SECRET_KEY` — Required for Checkout Session creation (`422 BILLING_PROVIDER_NOT_CONFIGURED` if missing)
- `STRIPE_WEBHOOK_SECRET` — Required for `POST /api/v1/billing/webhooks/stripe` (`503 STRIPE_WEBHOOK_SECRET_MISSING` if missing)
- `RAZORPAY_KEY_ID` & `RAZORPAY_KEY_SECRET` — Required for Razorpay order creation
- `RAZORPAY_WEBHOOK_SECRET` — Required for `POST /api/v1/billing/webhooks/razorpay` (`503` if missing)

---

## 4. Modified Files (Phase 2)

- `apps/api/package.json` (`stripe` SDK added)
- `apps/api/src/app.ts` (`rawBody` capture)
- `apps/api/src/modules/billing/billing.routes.ts`
