# NEQTRA AI — Call Queue, Lead Import & Sequential Power Dialer Architecture (Stage 4)

## 1. Lead Import Pipeline (`lead-import.service.ts`)
- **Phone Validation**: Powered by `libphonenumber-js` (MIT) — parses and normalizes all numbers to strict E.164 (`+14155552671`, `+919876543210`) with ISO-2 country inference.
- **Pre-Commit Preview (`POST /api/v1/dialer/leads/import-preview`)**:
  - Maps all 11 standard fields (`first_name`, `last_name`, `phone`, `email`, `company`, `country`, `timezone`, `list_name`, `assigned_sdr`, `consent_status`, `source`).
  - Rejects invalid numbers, detects in-file and in-queue duplicates, and blocks `DoNotCallEntry` / `REVOKED` consent contacts before writing a single row.
- **Commit (`POST /api/v1/dialer/leads/import`)**:
  - Resolves SDR emails to workspace members, creates/reuses `DialerList`, and returns exact counts (`importedCount`, `duplicateCount`, `suppressedCount`, `invalidCount`, row-level `issues`).

## 2. Sequential Power Dialer (`power-dialer.service.ts`)
- **Strictly Sequential by Default**: Reserves **1 eligible lead at a time** per SDR (`DialerSession` + ordered `DialerQueueItem`s). Predictive/parallel dialing is disabled by default.
- **Execution-Time Guards**:
  - Every `POST /api/v1/dialer/sessions/:id/next` re-verifies `DoNotCallEntry`, `ConsentStatus`, and lead local timezone calling hours (`CallingPolicy`).
  - Supports `Start`, `Dial Now`, `Skip`, `Next Lead`, `Pause`, `Resume`, and `Stop`, emitting real-time `dialer.queue.updated` events over `realtimeBus`.

## 3. Sales Sequence Call Tasks (`POST /api/v1/dialer/leads/sync-sequences`)
- Pulls active `WorkflowEnrollment` contacts into the **Sequence Leads** sub-tab (`sequenceId != null`).
- Enforces all stop conditions at sync and execution time:
  - Organization suspended → halted (`403`)
  - Sequence paused (`isActive === false`) → skipped
  - Contact already has a `SCHEDULED`/`CONFIRMED` meeting → skipped
  - Number on `DoNotCallEntry` or invalid E.164 → skipped
