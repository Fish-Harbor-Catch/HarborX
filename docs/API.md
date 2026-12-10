# HarborX API

Base path: `/api`. Requests and responses use JSON except CSV export. Login sets an HttpOnly session cookie. Browser calls use credentials; do not store JWTs in localStorage.

Auction officer is a separate permission on an active Admin account. Migration 004 grants it to no existing account. A database operator can assign or transfer the single designation using `node backend/scripts/set-auction-operator.js <active-admin-email>` with the intended database configured; the change is audited. The user-management API cannot grant it. The seeded demo Admin is the designated officer.

Error shape: `{ "error": "A readable explanation" }`. Common status codes: 400 invalid input, 401 missing/expired session, 403 role or verification restriction, 404 missing record, 409 workflow conflict or bid no longer meeting the minimum.

## Authentication

| Method | Path | Access | Body / result |
| --- | --- | --- | --- |
| GET | `/health` | Public | Service/database status, demo flag, commission rate |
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

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| GET | `/payments` | Signed in | Admin sees all invoices; Seller/Buyer sees their own |
| GET | `/lots/:id/payments` | Admin, owning Seller, or winning Buyer | Payment receipt history |
| POST | `/lots/:id/payments` | Admin | Body `{ "amount": 40000, "reference": "BANK-001" }`; rejects overpayment |
| GET | `/users` | Admin | Public user records |
| PATCH | `/users/:id` | Admin | `active` boolean and/or one buyer verification field: `verification_status` (`pending`, `verified`, or `rejected`) or legacy `verified` boolean. The two verification fields cannot be sent together; legacy `false` resets to pending. Cannot alter Admin status. |
| GET | `/activity` | Signed in | Latest 25 relevant audit events |
| GET | `/reports` | Admin | All lots with report fields and generation timestamp |
| GET | `/reports/export` | Admin | CSV download; cells protected against common formula injection prefixes |

## Configuration

See `backend/.env.example`. Production requires a normal PostgreSQL connection, a long JWT secret, and disabled demo seeding. Normal production cookies require HTTPS; local Docker testing explicitly opts out of Secure cookies while bound to loopback.