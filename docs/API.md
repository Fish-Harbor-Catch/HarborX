# HarborX API

Base path: `/api`. Requests and responses use JSON except CSV export. Login sets an HttpOnly session cookie. Browser calls use credentials; do not store JWTs in localStorage.

Admins can append a payment correction with `POST /lots/:id/payments/:paymentId/corrections` and body `{"corrected_amount": 100.00, "reason": "Correct receipt amount", "request_key": "UUID"}`. Zero reverses a payment. A new correction returns 201; an identical retry returns 200. A reused key with different data, an unchanged amount, or an overpayment returns 409. The response contains `correction` and `duplicate`. The payment history endpoint retains original payments and includes effective amounts and a `corrections` array.

Auction officer is a separate permission on an active Admin account. Migration 004 grants it to no existing account. A database operator can assign or transfer the single designation using `node backend/scripts/set-auction-operator.js <active-admin-email>` with the intended database configured; the change is audited. The user-management API cannot grant it. The seeded demo Admin is the designated officer.

Error shape: `{ "error": "A readable explanation" }`. Common status codes: 400 invalid input, 401 missing/expired session, 403 role or verification restriction, 404 missing record, 409 workflow conflict or bid no longer meeting the minimum.

## Authentication

| Method | Path | Access | Body / result |
| --- | --- | --- | --- |
| GET | `/health` | Public | Service/database status, demo flag, commission rate (unthrottled) |
| GET | `/health/live` | Public | Database-independent liveness; 200 |
| GET | `/health/ready` | Public | Database readiness; 200 or 503 within two seconds |
| POST | `/auth/register` | Public | `name, email, password, role, phone?, boat_name?`; role must be `seller` or `buyer`, password 12–128 characters. New buyers start with `verification_status: "pending"`; sellers are verified. |
| POST | `/auth/login` | Public | `email, password`; returns public user and session cookie |
| POST | `/auth/logout` | Signed in | Revokes the current session and clears its cookie |
| GET | `/auth/me` | Signed in | Current public user |
| PATCH | `/auth/profile` | Signed in | `name, phone, boat_name` |
| PATCH | `/auth/password` | Signed in | `current_password`, `new_password` (12–128 characters and different from the current password). Revokes all existing sessions and issues a replacement cookie for the current browser. |

Session IDs are checked against server-side records and expire after 12 hours. Migration 005 invalidates legacy cookies without a session ID; users must sign in again. Logout revokes its session, password changes revoke all prior sessions, and disabled accounts cannot use existing sessions. Cookies are HttpOnly, SameSite=Lax and Secure in production unless explicitly disabled for local testing. State-changing requests reject untrusted browser origins, and authentication and password changes are rate limited. Requests without an Origin header are permitted for non-browser clients.

## Catches and auctions

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/lots` | Signed in | Visible lots with seller/winner, bid count, payment balance |
| GET | `/lots/:id` | Signed in | One visible lot, accepted bids, and events |
| GET | `/lots/:id/photo` | Signed in | Uploaded photo bytes, subject to the same visibility rules as the lot |
| POST | `/lots` | Seller | Register pending catch |
| PATCH | `/lots/:id` | Owning Seller | Edit a pending catch |
| POST | `/lots/:id/publish` | Auction Officer | Approve pending catch |
| POST | `/lots/:id/reject` | Auction Officer | Reject pending catch; body `{ "reason": "Reason of at least five characters" }` |
| POST | `/lots/:id/start-round` | Auction Officer | Start next of at most three rounds; body `{ "minutes": 10 }`, range 1–120 |
| POST | `/lots/:id/end-round` | Auction Officer | End active round immediately |
| POST | `/lots/:id/arrival` | Auction Officer | Body `{ "actual_weight": 100 }` |
| POST | `/lots/:id/close` | Auction Officer | Finalize after arrival and round end; award or mark unsold |
| POST | `/lots/:id/cancel` | Auction Officer or eligible Seller | Body `{ "reason": "Reason of at least five characters" }`; Sellers can only cancel their own pending catches |
| POST | `/lots/:id/bids` | Verified Buyer | Body `{ "amount": 1050, "request_key": "UUID" }`; amount is LKR/kg. Pending and rejected buyers cannot bid. |
| GET | `/my-bids` | Buyer | Own accepted bid history and current position |

### Catch request example

```json
{
  "client_id": "21a7737f-65e0-4798-8ac5-235d3e9a7802",
  "species": "Yellowfin Tuna",
  "grade": "A",
  "weight": 100,
  "base_price": 1000,
  "min_increment": 50,
  "harbor": "Dikkowita",
  "boat_name": "Ocean Pearl LK-2048",
  "arrival_at": "2026-11-05T04:30:00.000Z",
  "notes": "Fresh catch, stored on ice.",
  "image_key": "tuna"
}
```

`client_id` is optional for ordinary creation. Offline clients must reuse it when retrying a draft. Values are validated using the enums in `backend/src/app.js`. Dates are ISO-8601 UTC timestamps, not device-local strings.

On create or edit, an optional `photo` object accepts `mime_type` and base64 `data` for a JPEG, PNG or WebP image up to 5 MB. An edit can omit `photo` to retain the existing file or send `null` to remove it. Lot reads provide `photo_version` when a photo exists. The binary response is served separately and is excluded from offline caching.

## Payments, users, and reports

Admins may extend an outstanding sold invoice with `PATCH /lots/:id/payment-deadline`:
`{"payment_deadline":"2030-01-01T12:00:00Z","reason":"Approved extension","request_key":"d739f14c-c67f-47bc-87fa-641f543ce535"}`.
The new timezone-aware deadline must be later than both the existing deadline and database time; the reason must contain 5–500 characters. A new extension returns 201 with `extension` and `duplicate: false`; an identical retry returns 200 with the same extension. Conflicting keys and ineligible invoices return 409. The original deadline is unchanged. Authorized payment history returns both deadlines and Admin-only `extensions`. The update, history and audit event are transactional. Current status is recalculated against the effective deadline. Recorded historical overdue reconstruction is available only in the disabled-by-default preview; confirmed buyer lateness remains unknown.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/payments` | Signed in | Admin sees all invoices; Seller/Buyer sees their own |
| GET | `/lots/:id/payments` | Admin, owning Seller, or winning Buyer | Payment receipt history |
| POST | `/lots/:id/payments` | Admin | Record a received payment; rejects overpayment |
| POST | `/lots/:id/payments/:paymentId/corrections` | Admin | Append an amount correction or reversal |
| PATCH | `/settings/commission` | Admin | Update the rate for future closures |
| GET | `/users` | Admin | Public user records |
| PATCH | `/users/:id` | Admin | `active` boolean and/or one buyer verification field: `verification_status` (`pending`, `verified`, or `rejected`) or legacy `verified` boolean. The two verification fields cannot be sent together; legacy `false` resets to pending. Cannot alter Admin status. |
| GET | `/activity` | Signed in | Latest 25 relevant audit events |
| GET | `/reports` | Admin | All lots with report fields and generation timestamp |
| GET | `/reports/export` | Admin | CSV download; cells protected against common formula injection prefixes |

### Commission and financial calculations

Phase 6 reporting is under development. `GET /api/reports/analytics` is currently
Admin-only and accepts `period` (`daily`, `weekly`, `monthly`, or `custom`), `date`
for calendar periods, or `start_date` and `end_date` for custom periods. Dates are
interpreted in Asia/Colombo; weeks start on Monday and custom final days are inclusive.
The maximum range is 366 days. Optional filters are `species`, `status`, `search`,
`sort`, `order`, `page`, and `limit` (maximum 100); `outstanding_only=1` restricts
the invoice cohort before totals and pagination. Invoice totals use sold-auction
closure dates and stored financial snapshots. Payment activity instead uses payment and
correction recording timestamps, irrespective of auction closure date. Its applicable
filters are `species`, invoice/participant `search`, `method` (`cash`, `bank_transfer`,
or `legacy`) and `event_type` (`payment`, `correction`, or `reversal`); invoice payment
status does not filter activity. Corrections contribute the signed difference from the
previous amount, and do not create another receipt. Recording times do not prove buyer
payment or bank settlement times. Recorded catch totals use creation timestamps and
apply species and search, not invoice-status filters. Current outstanding is not a past
period-end balance. Seller net is an invoice entitlement, not confirmed disbursement;
commission is allocated, not necessarily collected. Seller and Buyer report access
requires separate team approval and is not granted here.
Reporting checks correction previous-amount chains and flags affected invoice or
collection results; CSV exports reject affected results. This check cannot establish
that no historical records are missing and is not a replacement for reconciliation.

`GET /api/reports/analytics/export` accepts `type=auctions`, `summary`, `commission`,
`sellers`, `collections`, `outstanding`, or `species`. It applies the corresponding
filters and date semantics, exports all matching rows up to 10,000, and rejects larger
results. Collections export recorded payment and adjustment events; species export
contains recorded and sold quantities. UTF-8 CSV quotes cells and neutralizes dangerous
formula prefixes in text while retaining numeric adjustments. Both routes require
Admin access and use private no-store responses. The existing auction code is the
invoice reference; there is no separate invoice identifier or seller-payout ledger.
For example, `GET /api/reports/analytics?period=weekly&date=2026-12-03&method=cash`
returns `timezone`, inclusive `start`, exclusive `end`, `evaluated_at`, `summary`,
paginated invoice `rows`, `activity` totals, `activity_rows` and `activity_pagination`,
`activity_by_method`, sales and activity trends, seller summaries, species summaries,
and `recorded_catch`. Numeric financial fields are database decimal values; consumers
must not use floating-point arithmetic to derive authoritative balances. An example
collection export is `/api/reports/analytics/export?period=monthly&date=2026-12-01&type=collections`.
The reporting interface uses the same Admin-only endpoints. Isolated PGlite checks cover
reporting totals, date boundaries, authorization, correction movements and CSV handling.
PostgreSQL 16.16 checks cover reporting totals and export and exercise a concurrent
payment during a repeatable-read report snapshot. Reporting browser checks cover
representative workflows on the configured desktop and mobile projects. This is not
exhaustive coverage, a native-speaker review or a production-readiness claim.
Sale and collection trends use hourly Colombo buckets for daily reports and calendar-day
buckets otherwise, including zero buckets. They describe different event types and do not
represent historical outstanding balances.

`GET /health` returns the current `commission_rate`. Admins can change it with
`PATCH /settings/commission`, for example `{"rate": 7.25}`; the response is
`{"commission_rate": 7.25}`. The numeric rate must be between 0 and 100 with at
most two decimal places. Changes are audited and apply to future auction closures;
closed lots retain their stored rate and commission. The first setting is initialized
from `COMMISSION_RATE` (default 5) when first accessed.

At closure, gross is the winning price per kg multiplied by verified actual weight,
rounded to two decimals using database NUMERIC rounding (half away from zero).
Commission is the rounded gross multiplied by the applied rate divided by 100,
rounded the same way. Seller net is gross less commission; outstanding is gross less
effective payments. Weight is limited to two decimal places. Buyer payments record
receipts and do not establish seller disbursement. Overpayments are rejected.

### Payment receipts and corrections

An Admin can record a received payment using `POST /lots/:id/payments`:

```json
{"amount": 40000, "method": "bank_transfer", "reference": "BANK-001", "request_key": "d739f14c-c67f-47bc-87fa-641f543ce535"}
```

Methods are `cash` and `bank_transfer`. Omitting the method for older clients stores
`legacy`; existing records are also marked `legacy`. The reference is 3–100 trimmed
characters. Amount must be positive, at most 10,000,000 and have at most two decimal
places. A request key is optional for compatibility; clients should supply a UUID and
reuse it with identical data after an uncertain result. A new record returns 201 with
`{"ok":true,"payment":{"id":"…","lot_id":"…","amount":"40000.00","reference":"BANK-001","method":"bank_transfer"},"duplicate":false}`.
An identical retry returns 200 with the same payment and `duplicate: true`; reuse with
different data returns 409. Requests without a key are not idempotent. Amounts returned
from NUMERIC columns may be strings; `balance` is a JSON number.

`GET /payments` returns `invoices` restricted to all Admin invoices, the Seller's
own catches, or the Buyer's won lots. Invoice fields include `final_price`,
`commission_rate`, `commission`, `seller_net`, `paid_amount`, `outstanding_balance`,
`balance` and `payment_status`. `GET /lots/:id/payments` is restricted to Admin,
owning Seller or winning Buyer; it returns `payments` (including original `amount`,
`effective_amount`, method, reference, recorder and time), chronological `corrections`,
and `gross_sale`, `commission_rate`, `commission`, `seller_net`, `paid_amount`, `balance`.

An Admin can POST `{"corrected_amount":0,"reason":"Reverse duplicate receipt","request_key":"921298fc-e2e4-4605-8ef6-1e0217cf8ce7"}`
to `/lots/:id/payments/:paymentId/corrections`. Zero reverses the effective amount;
the original payment remains. The numeric amount must be nonnegative, at most
10,000,000 and have at most two decimal places; reason is 5–500 trimmed characters.
The UUID key is required. New corrections return 201 and identical retries return 200,
with `correction` and `duplicate` fields. Reuse with different data, unchanged amounts,
ineligible lots or overpayments return 409. Invalid input returns 400, unauthenticated
requests 401, unauthorized requests 403, and missing lots/payments 404. Corrections and
audit events are written in one transaction.

Payment history also returns `historical`, with recorded overdue occurrence timestamps,
the latest recorded settlement timestamp, a recorded late-settlement flag, qualifying
occurrences and evidence status. It reconstructs recorded balances at applicable
deadlines using payment, correction and extension timestamps; extensions approved by
the deadline replace it. Recording time is not proof of buyer receipt time, so buyer
attribution remains unknown and qualifying occurrences are currently empty. Equal-time
financial events are marked uncertain. This preliminary reconstruction requires further
verification before use for monitoring.

`GET /admin/payment-monitoring` is Admin-only and returns `window_start`, `window_end`
and `buyers` with recorded-overdue invoice counts, current overdue count and outstanding
amount, recorded late-settlement count, latest recorded occurrence, and a repeated-recorded
indicator. The window includes both endpoints of the preceding 90 days. Confirmed buyer
attribution is unknown (`confirmed_repeat_late_payer` is null); recorded lateness is not
proof of misconduct and does not trigger penalties. Reconstruction remains preliminary.
If any included invoice has insufficient historical evidence, the buyer's aggregate
evidence status is `insufficient`. Earlier occurrences remain countable only when the
reconstruction can support them independently; an invoice counts at most once.
Unexplained current balance or deadline mismatches can indicate missing earlier events
and suppress historical occurrence claims. Matching snapshots cannot prove history is
complete. Equal-time extensions without reliable ordering are treated as uncertain;
settlement at a deadline is on time and an extension at that deadline replaces it.
A correction at the deadline that changes whether the invoice is settled is uncertain.

This endpoint and the `historical` payment-history field are disabled by default.
Set `PAYMENT_MONITORING_PREVIEW=true` explicitly in a development or test environment
to expose the preview; production always disables it. An authenticated Admin receives
404 when the preview is disabled, while the usual authentication and role checks still
apply. Normal payment, correction and deadline histories remain available. The health
response exposes `payment_monitoring_preview` so the interface respects the server
setting. This preview is not operational monitoring and requires further verification.

The invoice countdown uses server time as its anchor and monotonic elapsed time in the
browser. Returning from a background tab after 30 seconds requests fresh server data;
the server remains authoritative for payment status. Deadline extension requests retain
their account-scoped intent for manual reconciliation after uncertain results. A
confirmed extension whose dashboard refresh fails is reported separately from an
unconfirmed mutation. Browser storage failures prevent unsafe replacement requests.
The deadline-extension lost-response scenario and basic invoice search and filtering
are exercised in desktop Chromium, Android Chromium and iPhone WebKit against the
isolated browser-test server. The separate enabled-preview suite also exercises the
monitoring interface; further browser verification is required before release.

The enabled preview browser suite uses `playwright.monitoring.config.js` and a separate
in-memory test server with `PAYMENT_MONITORING_PREVIEW=true`; the standard browser
server remains default-off. Browser checks cover authorized preview access, search,
refresh, loading and recovery, and the actual historical response. Controlled-clock
tests exercise countdown advancement, boundary refresh, wall-clock changes and
cleanup. A separate test fixture includes buyers whose count and balance order differ
to exercise monitoring sorting. These tests are not a complete accessibility audit.
The background-recovery test drives visibility and monotonic time across the deadline,
and verifies that overlapping recovery and boundary triggers issue one refresh.
An extension test uses an actual committed deadline change and a controlled clock to
check the old and new boundaries. Commission browser checks cover 0%,
100%, persistence and preservation of existing invoice snapshots; they are not an
exhaustive commission interaction audit.

Deadline-extension browser tests use an isolated in-memory database and exercise
storage read, write and removal failures; malformed retained data; duplicate submits;
offline and reconnect behavior; account isolation across two Admins; sign-out and
sign-in through the UI; and confirmed mutations followed by refresh failure. Retained
requests are account scoped but browser storage is not an authorization boundary.
Payment and correction forms refuse a new mutation when retained-intent storage cannot
be read, parsed or written. They restore the original payload for a retry and retain it
after uncertain outcomes. Confirmation is displayed separately if subsequent storage
cleanup or financial refresh fails. Browser storage can be cleared or become unavailable;
it does not provide an atomic cross-tab lock, so server idempotency and transaction locks
remain essential. These browser checks do not cover every account-switch, offline or
reauthentication scenario for payments and corrections.
Two-tab browser tests cover detectable conflicting retained payment, correction and
deadline-extension requests and replay the original request against the real API.
The extension form rereads storage before submission and exposes an existing intent
instead of replacing it. This remains a non-atomic read/write: simultaneously starting
independent operations in separate tabs can race, so database locking and idempotency
remain authoritative. Identical retries are distinct from independent operations.
An authorized auction closure browser workflow verifies a changed commission rate and
unchanged historical invoice snapshots. Historical preview browser fixtures exercise
recorded late settlement, insufficient evidence and unknown buyer attribution; an
intercepted empty response exercises the empty state without changing stored data.
The Phase 5.8A.3 financial browser rerun passed 123 executions (41 per browser);
the enabled-preview suite passed 21 (7 per browser). A later final-build run of the
four two-tab scenarios passed 12 executions, including simultaneous submissions.
These repeated runs are not additional unique scenarios.
An earlier combined run reported 32 failures, many timeouts, after an unusually long
run; the subsequent financial rerun passed, but the earlier timeout cause is unknown.
The broader repository browser suite was not run in that verification.
An authentication rejection revokes offline access before reloading the sign-in route;
the retained intent remains available for the same account. WebKit reauthentication
passed both targeted and combined browser checks after this recovery change. Countdown
recovery coalesces overlapping refreshes; it does not coordinate requests across tabs.
The extension and audit counts are checked after mutation and replay. These checks do
not establish production readiness or replace PostgreSQL concurrency verification.

Isolated PGlite checks cover extension audit rollback, fully paid rejection, and
concurrent identical and conflicting request keys. PGlite serializes these transactions;
they do not establish PostgreSQL multi-connection behavior. A local monitoring benchmark
with 1,000 invoices, 10 buyers, 750 payments, 250 corrections and 200 extensions
observed 38.5, 36.8 and 37.2 ms for three requests, a 5,959-byte response and about
636 MB process RSS. The fixture asserts exact balances and distinct invoice counts;
these observations are not a production scalability claim.

Separate PostgreSQL 16.16 tests verify payment and monitoring repeatable-read snapshots
during concurrent payments, replay and selected extension races, extension audit rollback,
and inclusive 90-day endpoints using a test-only fixed evaluation timestamp. A separate
1,000-invoice PostgreSQL fixture observed 16.9, 18.6 and 15.4 ms for three requests,
with a 5,062-byte response and approximately 101 MB process RSS. These local results
do not prove production scalability or exhaustive concurrency safety.

### Phase 7 verification carried forward

Before deployment, review the broader browser results and earlier intermittent
timeouts, and rerun relevant checks after integration. Review additional PostgreSQL
race schedules, cross-tab behavior without assuming atomic browser storage, and
incomplete historical evidence. Focused accessibility and dependency reviews have
been performed; independent security and assistive-technology reviews remain open.
A matching historical snapshot does not establish a complete event
history or prove buyer lateness. These results do not establish production readiness;
operational monitoring remains disabled.

### Frontend and verification limits

Admins have commission settings, manual payment and correction controls; authorized
buyers and sellers can view their relevant invoices and histories. The correction form
shows an estimated balance for new corrections. Financial mutations require a live
connection and are not added to the offline draft queue. Payment and correction intents
are retained in browser localStorage scoped by account and lot (and payment for
corrections), including request payloads and keys, not session tokens. They are not
automatically sent. Browser storage can be cleared, shared with scripts on the origin,
or unavailable; targeted browser coverage exercises retained intents and account
isolation, but cannot establish atomic cross-tab storage. The interface supports
English, Tamil and Sinhala.

## Configuration

See `backend/.env.example`. Production requires a normal PostgreSQL connection, a long JWT secret, and disabled demo seeding. Normal production cookies require HTTPS; local Docker testing explicitly opts out of Secure cookies while bound to loopback.

Mutating API requests with an Origin or Referer must come from a configured
`CLIENT_ORIGIN` or the direct same-scheme, same-host origin. Missing-Origin requests
marked cross-site by Fetch Metadata are rejected. Headerless non-browser clients remain
supported. Behind a TLS-terminating reverse proxy, configure the public HTTPS origin
explicitly; do not infer trust from unverified forwarded headers. General lot responses
omit payment balances and financial audit details for users who are neither Admin nor
the invoice's Seller or winning Buyer. Financial activity events likewise require
current participant or Admin access, even when the account originally recorded the
event. See `SECURITY.md` for scope and limitations.
