# AK KHOSA MALL

The repository previously contained only a project title. This is the initial TypeScript/PostgreSQL application foundation; it is not yet a production-ready, fully operational marketplace.

## Current implementation

- Express API with PostgreSQL-backed sessions, secure password hashing, input validation, CSRF tokens, HTTP security headers, and login/registration rate limiting.
- Buyer and seller registration; public registration cannot assign the admin role. New sellers remain pending until an administrator approves them.
- Public product/category listing and search, persistent buyer cart, moderated seller product submission, and audited admin seller/product moderation.
- Responsive English/Urdu storefront shell and USD price formatting.
- PostgreSQL schema for accounts, sessions, products, carts, addresses, order snapshots, payment events, ledger entries, refunds, payouts, and audit records.
- Integer-cent USD accounting helper with a 10% commission / 90% seller share calculation.
- Checkout and payment methods explicitly remain unavailable until a payment provider is authorized and integrated. No payment is represented as received and no seller balance is posted.

Email verification/password-reset delivery, buyer checkout and orders, shipping, refunds and payouts, a complete buyer/seller/admin UI, production payment integration, tax/customs, localized country/address workflows, and comprehensive financial integration tests remain incomplete. See **Outstanding production work** below; do not treat this repository as ready to accept real orders or payments.

## Local development

Requirements: Node.js 20+ and PostgreSQL 13+.

1. Copy `.env.example` to `.env`; configure `DATABASE_URL` and set `SESSION_SECRET` to a unique random value of at least 32 characters. Do not commit `.env`.
2. Install dependencies with `npm ci`.
3. Run `npm run build` and `npm run migrate:up`.
4. Start with `npm run dev`. The app serves the storefront and API on `PORT` (default `3000`).
5. Run checks with `npm test` and `npm run typecheck`.

The initial `up` migration is transactional and uses `IF NOT EXISTS`. The matching `npm run migrate:down` drops every table introduced by that migration and **deletes their data**; take and verify a database backup before using it. There is no migration history/version tracking yet.

The small PostgreSQL API integration suite truncates tables and must only be run against a dedicated database whose name ends in `_test`:

```sh
TEST_DATABASE_URL=postgresql://user:password@localhost:5432/ak_khosa_mall_test npm run test:integration
```

### First administrator

There is deliberately no public administrator registration. Create an account through the normal registration flow, verify its identity through an operational verification process, then have a trusted database operator promote that account:

```sql
UPDATE users
SET role = 'admin', seller_status = NULL, updated_at = now()
WHERE lower(email) = lower('admin@example.com')
  AND role = 'buyer';
```

Confirm exactly one row changed, and restrict database credentials and access. No admin account is seeded by the application.

## Environment and deployment notes

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | No | `development`, `test`, or `production`; defaults to development. |
| `PORT` | No | HTTP listener port; defaults to `3000`. |
| `DATABASE_URL` | Yes | PostgreSQL connection string; production uses TLS certificate verification. |
| `SESSION_SECRET` | Yes | At least 32 characters; use a unique secret manager value. |
| `PUBLIC_BASE_URL` | Yes | Public application URL; validated at startup. |

For production, deploy behind HTTPS and a correctly configured single trusted reverse proxy, set `NODE_ENV=production`, use a least-privilege PostgreSQL account, take backups, apply migrations deliberately, and monitor logs/health. `GET /api/health` checks PostgreSQL. Confirm the hosting platform supports Node 20+, persistent PostgreSQL, secure cookies, and serving static files. This project has not been deployed or verified against a hosting provider.

## Outstanding production work

- Integrate a verified email provider before enabling email verification or password reset. These flows are not implemented.
- Select and obtain approval for a payment provider. Build authenticated, signed webhooks and idempotent authorization/capture/refund/payout workflows. International marketplace split settlement and Pakistan payment-method eligibility must be confirmed directly with each provider. No card data is stored.
- Implement checkout, inventory reservation, multi-seller order lifecycle, shipping/tracking, cancellation, refunds/disputes, immutable ledger posting/reconciliation, and actual payout operations with serializable/locked PostgreSQL transactions.
- Build complete account, cart/checkout, buyer order, seller operations, and admin management interfaces; add safe image upload/storage and review/rating moderation.
- Complete locale dictionaries and country/currency/address/phone/shipping/tax/customs configuration. USD is the only supported stored/displayed currency; no exchange-rate conversion is implemented.
- Expand database-backed tests to cover multi-seller orders, settlement/reconciliation, refunds, payouts, and failure/idempotency cases; add migration version tracking, distributed rate limiting, operational logging/monitoring, backups/recovery and hosting-specific deployment verification.

Do not enable payments, advertise earnings, or expose order/payout operations until the corresponding provider integration and reconciliation tests are complete.
