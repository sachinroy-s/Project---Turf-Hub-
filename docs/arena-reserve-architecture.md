# Arena Reserve — System Architecture & Engineering Blueprint (v2.1)

> **Version:** 2.1 (Final Pre-Implementation Architecture — All P0, P1, H, M & L Review Findings Resolved)  
> **Status:** Submitted for Final Approval (**No application source files created or modified**)  
> **Architecture Pattern:** Modular Monolith (`backend/` Express REST API + `frontend/` React/Vite SPA + MongoDB Replica Set)  
> **Source of Truth:** Supersedes v1/v2.0; incorporates [architecture-audit-report.md](file:///C:/Users/nithi/.gemini/antigravity/brain/9d773ca0-848c-4777-a4b3-fe45d63b7caa/architecture-audit-report.md) and the subsequent MERN Code Review.

---

## 1. System Overview & Module Layout

```text
project - Turf Hub/
├── backend/
│   ├── src/
│   │   ├── config/            # env.js (Zod), db.js, cloudinary.js, razorpay.js, mailer.js, swagger.js, logger.js (pino)
│   │   ├── middleware/        # requestId, helmet/cors, rateLimit, csrf, authenticate, authorize, idempotency, validate, upload, errorHandler
│   │   ├── modules/
│   │   │   ├── auth/          # Auth endpoints, Session model, cookie/JWT helpers
│   │   │   ├── users/         # User profile, avatar, Wishlist model & endpoints
│   │   │   ├── owners/        # OwnerProfile model, KYC verification, owner analytics
│   │   │   ├── categories/    # Category model & CRUD
│   │   │   ├── turfs/         # Turf model, discovery/search, post-approval edit tiers
│   │   │   ├── availability/  # TurfDayLock, Availability blocks, slot calculator
│   │   │   ├── bookings/      # Booking, SlotAllocation, state machine, bookingOrchestrator.service.js
│   │   │   ├── payments/      # Payment, Refund, WebhookEvent, Razorpay adapter
│   │   │   ├── settlements/   # Settlement financial ledger
│   │   │   ├── reviews/       # Review model, flagging, owner reply, rating aggregates
│   │   │   ├── notifications/ # Notification model, in-app + email outbox
│   │   │   ├── support/       # SupportTicket, SupportMessage, unread tracking
│   │   │   └── admin/         # AuditLog, PlatformSetting, JobLock, KPIs & moderation
│   │   ├── jobs/              # expirePendingBookings, completePastBookings, paymentReconciliation, mediaCleanup
│   │   ├── utils/             # ApiError, ApiResponse, asyncHandler, pagination, timezone, crypto
│   │   ├── app.js             # Express factory (Supertest-ready)
│   │   └── server.js          # Boot, DB connect, leader-locked jobs, graceful shutdown
│   └── tests/                 # unit/, integration/, fixtures/, setup.js (mongodb-memory-server replica set)
└── frontend/
    └── src/
        ├── app/               # App.jsx, router.jsx, queryClient.js, providers.jsx
        ├── api/               # axiosInstance.js (single-flight refresh mutex), endpoints.js
        ├── components/        # ui/, common/, guards/ (ProtectedRoute, RoleGuard, VerifiedOwnerGuard, EmailVerifiedGuard)
        ├── layouts/           # PublicLayout, CustomerDashboardLayout, OwnerDashboardLayout, AdminDashboardLayout
        ├── features/          # auth/, discovery/, turfs/, booking/, wishlist/, reviews/, notifications/, support/, owner/, admin/
        ├── hooks/
        └── utils/
```

### Strict Backend Dependency DAG (Zero Circular Dependencies)
```text
bookingOrchestrator.service.js
  ├──► availability   (TurfDayLock, Availability, slot computation)
  ├──► bookings       (Booking state machine, SlotAllocation, pricing snapshot)
  ├──► payments       (Payment, Refund, WebhookEvent, Razorpay adapter)
  ├──► settlements    (Settlement ledger creation/adjustment)
  └──► notifications  (in-app + email outbox)
```
Peer domain services (`bookings`, `payments`, `availability`, `settlements`) **never** import each other directly.

---

## 2. Database Relationship Diagram (All 21 Collections)

```mermaid
erDiagram
    User ||--o{ Session : "holds"
    User ||--o| OwnerProfile : "owns (role=owner)"
    User ||--o{ Booking : "books (customer)"
    User ||--o{ Review : "writes"
    User ||--o{ Wishlist : "saves"
    User ||--o{ Notification : "receives"
    User ||--o{ SupportTicket : "opens"
    User ||--o{ AuditLog : "performs (actor)"

    OwnerProfile ||--o{ Turf : "operates (ownerProfileId)"
    User ||--o{ Turf : "owns (ownerUserId)"
    Category ||--o{ Turf : "categorizes"

    Turf ||--o{ TurfDayLock : "serializes day"
    Turf ||--o{ Availability : "blocks windows"
    Turf ||--o{ Booking : "reserved in"
    Turf ||--o{ SlotAllocation : "locks 30m ticks"
    Turf ||--o{ Review : "rated by"
    Turf ||--o{ Wishlist : "saved in"

    Booking ||--o{ SlotAllocation : "claims"
    Availability ||--o{ SlotAllocation : "claims"
    Booking ||--o{ Payment : "paid via"
    Booking ||--o| Settlement : "settled by"
    Booking ||--o| Review : "reviewed via"
    Booking ||--o{ SupportTicket : "disputed in"

    Payment ||--o{ Refund : "refunded via"
    SupportTicket ||--o{ SupportMessage : "contains"
```

*(Standalone singleton/operational collections not linked via FK: `WebhookEvent`, `PlatformSetting`, `JobLock`.)*

---

## 3. Complete Collection Necessity & Index Audit (21 Collections)

| # | Collection | Why Necessary (No Overlap) | Critical Indexes & Constraints |
| :---: | :--- | :--- | :--- |
| 1 | `User` | Identity, credentials, role, `isEmailVerified`, `status` | `{ email: 1 }` unique; `{ role: 1, status: 1 }` |
| 2 | `Session` | Multi-device refresh tokens + `familyId` reuse detection | `{ tokenHash: 1 }` unique; `{ userId: 1, revokedAt: 1 }`; TTL `{ expiresAt: 1 }` *(cleanup only — **M-1**)* |
| 3 | `OwnerProfile` | Vendor business KYC, docs, `verificationStatus` | `{ userId: 1 }` unique; `{ verificationStatus: 1, createdAt: -1 }` |
| 4 | `Category` | Sports taxonomy | `{ slug: 1 }` unique; `{ isActive: 1, sortOrder: 1 }` |
| 5 | `Turf` | Facility catalog, `ownerUserId`, `ownerProfileId`, `location.geo`, aligned `operatingHours`, `pricing`, `cancellationPolicy` | `{ slug: 1 }` unique; `{ 'location.geo': '2dsphere' }`; text index; `{ ownerUserId: 1, approvalStatus: 1 }`; `{ approvalStatus: 1, isActive: 1, 'location.city': 1 }` |
| 6 | `TurfDayLock` | Optimistic lock doc per `(turfId, date)` incremented inside transactions to prevent snapshot write-skew | `{ turfId: 1, date: 1 }` unique |
| 7 | `Availability` | Owner-blocked / maintenance / offline-booking windows | `{ turfId: 1, startAt: 1, endAt: 1 }`; `{ turfId: 1, date: 1 }` |
| 8 | `Booking` | Reservation record, `pricingSnapshot` (incl. `ownerNetPaise`), `status`, `paymentStatus`, `holdExpiresAt`, `cancellation`, `statusHistory` | `{ bookingCode: 1 }` unique; `{ status: 1, holdExpiresAt: 1 }`; `{ ownerUserId: 1, startAt: -1 }`; `{ userId: 1, createdAt: -1 }` |
| 9 | `SlotAllocation` | Discrete 30-min UTC tick locks (`turfId`, `tickStartAt`, `holderType: 'booking' \| 'availability'`, `holderId`) | `{ turfId: 1, tickStartAt: 1 }` **unique**; `{ holderType: 1, holderId: 1 }` |
| 10 | `Payment` | Razorpay order & capture ledger (one active order per booking) | `{ providerOrderId: 1 }` unique; `{ providerPaymentId: 1 }` unique sparse; **partial unique** `{ bookingId: 1 }` where `status ∈ ['created', 'authorized', 'captured']` |
| 11 | `Refund` | Dedicated refund ledger supporting partial/full/retry (`paymentId`, `bookingId`, `amountPaise`, `status: pending\|processed\|failed`, `retryCount`, `lastError`) | `{ providerRefundId: 1 }` unique sparse; `{ status: 1, updatedAt: 1 }`; `{ bookingId: 1 }` |
| 12 | `WebhookEvent` | Idempotent raw webhook log (handles commit-order races safely) | `{ provider: 1, eventId: 1 }` unique; `{ status: 1, receivedAt: 1 }` |
| 13 | `Settlement` | Multi-vendor net payable ledger (`grossPaise`, `platformFeePaise`, `taxPaise`, `refundedPaise`, `netPayablePaise`, `status: pending\|ready\|paid\|clawback`) | `{ bookingId: 1 }` unique; `{ ownerUserId: 1, status: 1 }` |
| 14 | `Review` | Verified completed-booking review, owner reply, `flaggedBy[]`, materialized `flagCount`, `moderationStatus` | `{ bookingId: 1 }` unique; `{ turfId: 1, moderationStatus: 1, createdAt: -1 }`; `{ moderationStatus: 1, flagCount: -1, createdAt: -1 }` (**M-2**) |
| 15 | `Wishlist` | Customer saved turfs | `{ userId: 1, turfId: 1 }` unique; `{ userId: 1, createdAt: -1 }` |
| 16 | `Notification` | In-app notifications + email outbox (`emailStatus`, `emailRetryCount`) | `{ recipientId: 1, isRead: 1, createdAt: -1 }`; `{ emailStatus: 1, updatedAt: 1 }` |
| 17 | `SupportTicket` | Ticket header + `lastMessageAt`, `hasUnreadForUser`, `hasUnreadForAdmin` (**L-1**) | `{ ticketCode: 1 }` unique; `{ userId: 1, lastMessageAt: -1 }`; `{ status: 1, priority: -1, lastMessageAt: -1 }` |
| 18 | `SupportMessage` | Unbounded threaded replies with optional Cloudinary attachments | `{ ticketId: 1, createdAt: 1 }` |
| 19 | `AuditLog` | Append-only immutable trail of sensitive/admin/owner-cancel actions | `{ actorId: 1, createdAt: -1 }`; `{ targetType: 1, targetId: 1 }`; `{ action: 1, createdAt: -1 }` |
| 20 | `PlatformSetting` | Singleton DB config (`platformFeePercent`, `taxPercent`, `bookingHoldMinutes`, `maxAdvanceBookingDays`, `maxActiveHoldsPerUser`) | `{ key: 1 }` unique |
| 21 | `JobLock` | Distributed lease lock for cron jobs (`name`, `lockedBy`, `lockedUntil`) | `{ name: 1 }` unique |

---

## 4. Updated Booking Engine, Concurrency Rules & State Machines

### 4.1 Resolution of H-1 (Cross-Midnight Strategy)
- **v1 Release Rule (Explicit & Simple):** Restrict all turf operating schedules and bookings to **same-day local windows** in the turf's IANA timezone (`default: Asia/Kolkata`).
  - Zod & Mongoose enforce: `openTime < closeTime` (e.g., `05:00` to `23:30`; maximum `closeTime` is `23:30` or `24:00` expressed as end-of-day within that single local `date`).
  - Any booking request whose `[startAt, endAt)` spans past local midnight is rejected with `400 Bad Request`.
- **v2 Forward-Compatibility:** If overnight venues (`22:00–02:00`) are added later, `bookingOrchestrator` already computes the touched date list and acquires `TurfDayLock` documents in **sorted ascending `date` order** inside the transaction to prevent deadlocks.

### 4.2 Resolution of H-2 (30-Minute `SlotAllocation` Alignment Rules)
- The global atomic allocation quantum is **30 minutes** (`TICK_MINUTES = 30`).
- **Validation enforced at BOTH Zod (API) and Mongoose (Schema) layers:**
  1. `Turf.operatingHours.slotDurationMinutes` ∈ `{ 30, 60, 90, 120 }` (all exact multiples of 30).
  2. Every `schedule[].openTime` and `schedule[].closeTime` matches `/^([01]\d|2[0-3]):(00|30)$/` (or `24:00` for closing).
  3. Total open window `(closeMinutes - openMinutes)` must be `>= slotDurationMinutes`.
  4. `Availability` block `startTime` and `endTime` must also align strictly to `:00` or `:30` boundaries.
- **Tick Generation:** A booking or block covering `[startAt, endAt)` inserts exactly `(endAt - startAt) / 30min` rows into `SlotAllocation`. Unique index `{ turfId: 1, tickStartAt: 1 }` guarantees **mathematically zero overlap** under any concurrency level.
- **Release:** Cancelling, failing payment, or expiring a booking deletes its `SlotAllocation` rows inside the **same MongoDB transaction** that transitions `Booking.status`.

### 4.3 Booking State Machine

```mermaid
stateDiagram-v2
    [*] --> pending_payment : Txn acquires TurfDayLock +\ninserts SlotAllocation ticks

    pending_payment --> confirmed : Verified capture\n(checkout verify OR webhook)
    pending_payment --> payment_failed : Payment failed\n(releases SlotAllocation)
    pending_payment --> expired : Hold TTL elapsed\n(sweeper/lazy release)
    pending_payment --> cancelled : User cancels unpaid hold\n(releases SlotAllocation)

    confirmed --> checked_in : Owner marks arrival
    confirmed --> completed : Slot endAt passed (auto job)\nor owner marks complete
    confirmed --> no_show : Slot endAt passed, absent
    confirmed --> cancelled : Customer (policy refund) OR\nOwner emergency / Admin (100% refund)

    checked_in --> completed : Slot finished

    payment_failed --> [*]
    expired --> [*]
    cancelled --> [*]
    no_show --> [*]
    completed --> [*]
```

### 4.4 Unified Payment & Refund State Machines (Resolution of H-3)

**`Payment.status` (Single Source of Truth for Order/Charge):**
- `created` → `authorized` → `captured`
- `created` / `authorized` → `failed`

**`Refund.status` (Dedicated Sub-Ledger — Supports Partial/Full & Retries):**
- `pending` → `processed`
- `pending` → `failed` *(retried automatically by `paymentReconciliation.job.js` up to max attempts, then flagged for Admin alert)*

**Idempotent Order Creation & Retry Flow (H-3):**
1. Client calls `POST /api/v1/payments/create-order` with `{ bookingId }` (and optional `Idempotency-Key`).
2. Service verifies ownership, `booking.status === 'pending_payment'`, and `booking.holdExpiresAt > now`.
3. Service checks for an existing `Payment` with `{ bookingId, status: 'created' }`:
   - **If found:** Return `200 OK` with the **existing `providerOrderId`**, `amountPaise`, and Razorpay key ID (idempotent retry — never hits `11000`!).
   - **If not found** (first attempt or prior attempt is `failed`): Create a new Razorpay order and insert `Payment` with `status: 'created'`. If a racing request hits `11000` from the partial unique index, catch `11000`, re-read the winning `created` Payment, and return it with `200 OK`.
4. **Late Capture Protection:** If Razorpay webhook delivers `payment.captured` **after** `holdExpiresAt` released the slot, check if ticks are still free: if free, re-acquire & confirm booking; if taken, automatically create a `Refund` (`status: 'pending'`, full amount) and notify customer + admin.

---

## 5. Updated API Specifications (`/api/v1`)

Standard envelope: `{ success, message, data, meta? }` / `{ success: false, code, message, errors?, requestId }`.

| Module | Base Path | Key Endpoints & Contracts |
| :--- | :--- | :--- |
| **System** | `/api/v1` | `GET /health` (liveness), `GET /ready` (DB readiness) |
| **Auth** | `/api/v1/auth` | `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `POST /logout-all`, `GET /me`, `POST /verify-email`, `POST /resend-verification`, `POST /forgot-password`, `POST /reset-password` |
| **Users** | `/api/v1/users` | `GET/PATCH /profile`, `POST /avatar`, `PATCH /change-password`, `GET /wishlist`, `POST/DELETE /wishlist/:turfId` |
| **Owners** | `/api/v1/owners` | `GET /profile`, `POST /verification`, `GET /turfs`, `GET /bookings`, `GET /analytics` (shows GMV, fees, refunds, `netPayablePaise`), `GET /settlements`, `GET /reviews` |
| **Categories** | `/api/v1/categories` | `GET /` (public), `POST /` (admin), `PATCH /:id` (admin), `DELETE /:id` (admin soft) |
| **Turfs** | `/api/v1/turfs` | `GET /` (search/filter; uses `$geoWithin` when combining radius + keyword), `GET /:slug` (public SEO), `GET /id/:id` (strict ObjectId), `POST /` (verified owner), `PATCH /:id` (edit-tier & booking-conflict guards), `DELETE /:id` (soft), `POST /:id/images`, `DELETE /:id/images/:imageId` |
| **Availability** | `/api/v1/availability` | `GET /turfs/:turfId?date=YYYY-MM-DD`, `GET/POST /turfs/:turfId/blocks`, `DELETE /blocks/:blockId` |
| **Bookings** | `/api/v1/bookings` | `POST /quote`, `POST /` (verified email + `maxActiveHoldsPerUser` + `Idempotency-Key`), `GET /my`, `GET /:id`, `GET /:id/receipt`, `PATCH /:id/cancel` (customer policy OR verified owner emergency 100% refund OR admin), `PATCH /:id/status` (owner: check-in/complete/no-show) |
| **Payments** | `/api/v1/payments` | `POST /create-order` (idempotent H-3 + `Idempotency-Key`), `POST /verify`, `POST /webhook` (raw body HMAC), `GET /booking/:bookingId` |
| **Reviews** | `/api/v1/reviews` | `GET /turfs/:turfId`, `POST /` (completed booking only), `PATCH /:id`, `DELETE /:id`, `POST /:id/reply` (owner), `POST /:id/flag` (`$addToSet` + `flagCount` **M-2**) |
| **Notifications** | `/api/v1/notifications` | `GET /` (incl. `unreadCount`), `PATCH /:id/read`, `PATCH /read-all` |
| **Support** | `/api/v1/support` | `POST /`, `GET /my` (sorted by `lastMessageAt`, includes `hasUnreadForUser` **L-1**), `GET /:id` (clears reader's unread flag), `POST /:id/messages` (supports Cloudinary attachment, updates `lastMessageAt` + opposite unread flag) |
| **Admin** | `/api/v1/admin` | `GET /overview` (short-TTL cached), `GET /users`, `PATCH /users/:id/status` (no self-suspend / last-admin guard), `GET /owners`, `PATCH /owners/:id/verify` (cascade on suspend), `GET /turfs`, `PATCH /turfs/:id/moderate`, `GET /bookings`, `GET /payments`, `POST /payments/:id/refund` (`Idempotency-Key`), `GET /settlements`, `GET /reviews` (sorted by `flagCount`), `PATCH /reviews/:id/moderate`, `GET /support` (`hasUnreadForAdmin`), `PATCH /support/:id`, `GET/PATCH /settings`, `GET /audit-logs`, `GET /reports/export` (CSV) |

*(All `wishlist` routes live cleanly inside `users` — module list matches API routes 1:1.)*

---

## 6. Updated Security Strategy

- **Session Validation Independent of TTL (M-1):** `POST /auth/refresh` **always** queries `{ tokenHash, revokedAt: null, expiresAt: { $gt: new Date() } }`. TTL index on `expiresAt` is strictly for background storage reclamation.
- **Refresh Token Reuse Detection:** Rotating a refresh token revokes the old `Session`. If a revoked token from a `familyId` is ever presented again, **all sessions in that `familyId` are immediately revoked** and the event is logged.
- **Cookies & CSRF:** HTTP-only, `Secure` (prod), `SameSite=Lax`. State-changing endpoints enforce `Origin`/`Referer` check against allowlist (excluding Razorpay raw-body webhook which verifies HMAC-SHA256).
- **Authorization & Anti-Abuse:**
  - Role check (`requireRoles`) + ownership check (`ownerUserId === req.user._id`) on every service method.
  - Unverified email blocked from `POST /bookings`.
  - `PlatformSetting.maxActiveHoldsPerUser` (default 2) stops inventory-hoarding DoS.
  - Admin cannot suspend self or demote/suspend the last active `admin`.
- **Upload & Input Hygiene:** `helmet()`, strict `CORS`, rate limiting (stricter on `/auth`, `/bookings`, `/payments`), Zod strict parsing, Multer memory buffer + MIME/magic-byte validation (5 MB cap), `$` operator injection prevention.
- **Swagger & Seeds:** `/api-docs` gated by env flag (`ENABLE_SWAGGER=true`) in production; `seed.js` throws immediately if `NODE_ENV === 'production'`.
- **Privacy:** Soft account deletion anonymizes PII while keeping financial `Booking`, `Payment`, `Refund`, `Settlement`, and `AuditLog` integrity intact.

---

## 7. Updated Testing Strategy

| Area | Test Cases (Vitest + Supertest + `mongodb-memory-server` Replica Set) |
| :--- | :--- |
| **Schemas & Indexes (Phase 2)** | All 21 models validate required fields/enums; reject `openTime: "06:15"` & `closeTime <= openTime` (**H-1, H-2**); enforce unique `SlotAllocation`, partial unique active `Payment`, unique `WebhookEvent`, TTL index on `Session`, `Review` `flagCount` index (**M-2**) |
| **Auth & Sessions** | Register, login, multi-device sessions, refresh rotation, reuse detection revokes `familyId`, expired session rejected *before* TTL purge (**M-1**), `logout-all`, `401`/`403` RBAC |
| **Turfs & Availability** | Verified owner gate, cross-owner `403`, post-approval edit tier reset, block vs existing booking `409`, `$geoWithin` + keyword query works without MongoDB error |
| **Booking Engine** | Same-day enforcement (**H-1**), 30-min tick alignment (**H-2**), `Promise.all` concurrent overlapping booking race (1 winner), booking vs block race (1 winner), unverified email `403`, `maxActiveHoldsPerUser` `429/409`, hold expiry releases ticks, auto-complete unlocks review, owner emergency cancel triggers 100% refund |
| **Payments & Refunds** | Double `POST /payments/create-order` returns same `providerOrderId` (**H-3**), valid HMAC verify, tampered signature `400`, duplicate webhook idempotent `200`, late capture auto-refund, refund retry job |
| **Reviews & Support** | Completed-booking gate, duplicate flag by same user increments `flagCount` once (**M-2**), ticket reply updates `lastMessageAt` & opposite unread flag, opening thread clears reader's unread flag (**L-1**) |
| **Admin & Security** | Owner suspension cascades `isActive: false`, admin self-suspend blocked, audit logs appended, CSV export, rate limiter triggers |
| **Frontend (RTL + Vitest)** | Axios single-flight refresh mutex, discovery URL filter sync, slot selector states, checkout retry/expiry modal, role/verified-owner/email-verified route guards |

---

## 8. List of Resolved Findings

| ID | Original Issue | Resolution in v2.1 |
| :---: | :--- | :--- |
| **P0-1** | Booking overlap write-skew | `TurfDayLock` + discrete 30-min `SlotAllocation` unique index |
| **P0-2** | Payment double-order & refund gaps | Partial unique `Payment` index, `WebhookEvent`, `Refund` ledger, reconciliation job |
| **P0-3** | Circular `bookings` ↔ `payments` dep | `bookingOrchestrator.service.js` strict DAG |
| **P0-4** | `Turf.ownerId` schema contradiction | Standardized `ownerUserId` + `ownerProfileId` + suspension cascade |
| **P0-5** | Missing multi-vendor ledger | `Settlement` collection + `ownerNetPaise` snapshot on `Booking` |
| **P0-6** | Single `refreshTokenHash` | `Session` collection with `familyId` + `logout-all` |
| **P0-7** | Inventory-hoarding DoS | `isEmailVerified` gate + `maxActiveHoldsPerUser` |
| **P1-1..9** | Missing jobs, owner cancel, review flag, API splits, UI guards, `$text`+`$near` | All resolved in Sections 1, 3, 5 & 7 |
| **H-1** | Cross-midnight `TurfDayLock` bypass | v1 explicitly restricted to same-day (`openTime < closeTime`); sorted multi-day lock path noted for v2 |
| **H-2** | Unaligned 30-min `SlotAllocation` ticks | Strict `:00` / `:30` alignment validated in Zod & Mongoose for schedules and blocks |
| **H-3** | Razorpay order retry hitting `11000` | `create-order` returns existing `created` `providerOrderId` idempotently (+ `11000` race fallback) |
| **M-1** | TTL eventual consistency on `Session` | Explicit `expiresAt > now && revokedAt === null` query guard |
| **M-2** | `Review.flaggedBy[]` sorting & dupes | `$addToSet` + materialized indexed `flagCount` |
| **L-1** | `SupportTicket` unread metadata | `lastMessageAt`, `hasUnreadForUser`, `hasUnreadForAdmin` maintained on write/read |

---

## 9. Remaining Known Risks (Accepted for v1)

| Risk | Severity | Mitigation |
| :--- | :---: | :--- |
| MongoDB `$text` lacks fuzzy/prefix matching | Low | Documented; upgrade path to Atlas Search / Meilisearch |
| Local dev without replica set lacks transactions | Medium | `mongodb-memory-server` replica set for tests; Docker/Atlas replica set guide for dev |
| Automated Razorpay Route bank payouts deferred | Medium | Explicit v1 Out-of-Scope; `Settlement` ledger tracks exact payables for manual payout reconciliation |
| Horizontal cron scaling relies on `JobLock` | Low | Sufficient for small clusters; BullMQ/Redis upgrade path when scaling past a few instances |
| Same-day booking limit excludes 24h venues in v1 | Low | Explicit v1 scope decision (**H-1**); sorted multi-day lock documented for v2 |

---

## 10. Explicit v1 Out-of-Scope
Promo/coupon codes · Recurring group bookings · Split payments · Automated Razorpay Route bank payouts · SMS/WhatsApp alerts · Overnight cross-midnight venues.
