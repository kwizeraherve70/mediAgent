# Plans, sign-up and billing

How hospitals join MediAgent, what each plan includes, and how payments work. Written 2026-11-25 (Phase 12); payments moved from Paypack (mobile money) to Dodo Payments (card subscriptions) on 2026-11-27. Prices moved to US dollars on 2026-11-28, matching the Dodo products.

## Plans

| Plan     | Price / month | Doctors   | Assistant conversations / month | Channels                  |
| -------- | ------------- | --------- | ------------------------------- | ------------------------- |
| Starter  | $10.99        | 5         | 500                             | Web chat                  |
| Standard | $30           | 20        | 2,000                           | Web chat, WhatsApp        |
| Pro      | $80           | Unlimited | 10,000                          | Web chat, WhatsApp, phone |

- Reception booking, the dashboards, email notifications and reports are in every plan.
- A conversation counts in the month it started, in the hospital's time zone. Conversations past the month's allowance go to reception: the web chat asks the patient to call, and WhatsApp messages land in the inbox. Conversations from earlier months carry on.
- The values are in `packages/shared/src/constants/plans.ts`. They are what the app **shows**; what Dodo **charges** is the price of each plan's product in the Dodo dashboard. Change both together.
- **Amounts** are stored as integers in the currency's smallest unit (cents: `1099` = $10.99) with an ISO 4217 code (`payments.amount` + `payments.currency`). Card charges are recorded in USD: the price, or Dodo's USD settlement if the card paid in another currency (adaptive pricing). The platform totals count USD payments only; franc payments recorded before 2026-11-28 keep their RWF amount.

## Subscription states

The state is computed from the dates on the hospital. It is never stored, so nothing has to run for it to change.

| State      | When                                                             | Effect                                                             |
| ---------- | ---------------------------------------------------------------- | ------------------------------------------------------------------ |
| Not billed | `billingExempt` (seed and pilot hospitals, set by a super admin) | Everything on                                                      |
| Free trial | Before the trial ends (30 days of Standard after sign-up)        | Everything on                                                      |
| Active     | Before `paidUntil` (an active card sets it to its next charge)   | Everything on                                                      |
| Ended      | Up to 7 days after the trial or paid period ends (grace)         | Everything on, with a banner and an email                          |
| Paused     | After that                                                       | The assistant (every channel) and patients' online booking are off |

When a hospital is paused:

- Staff keep full access.
- Reception keeps booking, and existing appointments and reminders continue.
- The web chat tells patients to call the hospital, and shows its number.
- WhatsApp messages get the "unavailable" note and go to the inbox.
- Phone callers are transferred to reception, or promised a callback.
- Paying (a new subscription, an updated card that is charged, or a manual payment) switches everything back on at once.

Admins get emails at 09:00 Kigali time: 7 days before the end, when the grace period starts, and when the assistant pauses. Each email is sent once per period. Every staff member sees the same states as a banner in the dashboard.

## Self-serve sign-up

1. On `/signup`, a clinic enters its name, the web address for patients (`/h/<slug>`), the admin's name, email and password, and agrees to the terms. The terms are a draft (`[Terms text to confirm]`).
2. This creates the hospital on a 30-day Standard trial. The hospital is **not live**: its public page, patient sign-in, chat, WhatsApp and phone routing all ignore it. The admin is signed in and gets an email to verify their address.
3. The setup wizard (`/dashboard/admin/setup`) walks the admin through these steps, reusing the normal settings screens:
   - confirm the email;
   - hospital details and opening hours;
   - departments;
   - doctors (each gets an invitation) and their weekly hours;
   - the booking policy;
   - **Go live**.
4. Go live checks all of these are done:
   - a verified admin email;
   - an address and phone;
   - opening hours;
   - a department;
   - a bookable doctor;
   - a doctor with weekly hours.

   It then publishes the hospital.

Abuse controls:

- Sign-up is limited to 5 per IP per hour and 3 per email per day.
- An email can only belong to one account.
- Some addresses are reserved (`RESERVED_SLUGS`).
- Nothing is visible to patients before Go live.
- A super admin can suspend any hospital.

## Payments (Dodo Payments: card subscriptions)

Hospitals pay with a debit or credit card through a monthly **Dodo Payments subscription**. Dodo is the merchant of record and hosts the card form, so card numbers never reach MediAgent.

### What the admin sees

On **Plan & billing**:

- **Not subscribed:** the admin picks a plan and selects **Subscribe**. They pay on Dodo's hosted checkout page and come back to `/dashboard/admin/billing?checkout=done`. The page shows "confirming" and checks every 3 seconds, for up to 90 seconds, until the subscription is active.
- **Subscribed:** the page shows the subscription's status and next charge. From there the admin can:
  - **Change plan:** the change applies at once, and the difference for the rest of the period is charged or credited.
  - **Card and invoices:** Dodo's customer portal, to update the card or download invoices.
  - **Cancel at the end of the period**, or undo that.

What is left of the free trial or of a paid period becomes Dodo's `trial_period_days`. The card is first charged when that runs out, so subscribing early loses nothing. Each succeeded charge emails the admins a receipt.

### How it works

```
admin ──POST /billing/checkout {plan}──▶ API ──customers.create (once) + checkoutSessions.create──▶ Dodo
  ◀──────────── { checkoutUrl } ─────────  │
admin ──pays on Dodo's page──▶ Dodo ──signed webhooks──▶ POST /api/v1/webhooks/dodo ──▶ hospital row
```

- **Webhooks are the source of truth.** The browser redirect only starts the "confirming" message.
  - `subscription.*` events (active, renewed, on_hold, past_due, plan_changed, updated, cancelled, expired, failed…) are mirrored onto the hospital: `dodo_subscription_id`, `_status`, `_cancel_at_period_end`, `_next_billing_at`, and the plan, from the product id.
  - An **active** subscription sets `paidUntil` to its next billing date. `paidUntil` is never shortened.
  - `payment.succeeded` / `payment.failed` / `payment.cancelled` record a `payments` row, one per Dodo `payment_id`. A succeeded charge also extends `paidUntil` to the end of its service period. Either event alone is enough.
  - The $0 card check before a trial is not recorded.
- **Access still follows the dates.** A declined renewal leaves `paidUntil` where it was. The hospital then moves to **Ended** (7 days) and then **Paused**, as before. Meanwhile Dodo retries the card, and the banner tells staff that the card payment failed. When a retry or a new card succeeds, everything switches back on.
- **Verification:** the endpoint uses Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`). The signature is an HMAC-SHA256 over the raw body with `DODO_PAYMENTS_WEBHOOK_KEY`, and timestamps must be within 5 minutes.
  - The check uses the `standardwebhooks` library directly. The SDK's `webhooks.unwrap()` skips verification when it is given no headers.
  - A bad signature gets 401. A signed payload the API cannot read gets 400, and is logged.
  - The endpoint is off (404) without the secret.
- **Retries and ordering:** Dodo retries a delivery up to 8 times over about a day.
  - Deliveries are de-duplicated by `webhook-id` in `billing_webhook_events`. The id is stored only after the event was applied, so a failure on our side is retried.
  - Events can arrive out of order. A subscription event older than the stored `dodo_synced_at` is ignored.
- **After our own changes** (plan change, cancel), the API reads the subscription back from Dodo straight away, so the page is current without waiting for the webhook.
- **The `billing-sweep` job** (every 15 minutes) catches webhooks that were lost. It re-reads every live subscription from Dodo once a day, and hourly around its billing date.
- **Two subscriptions for one hospital**, for example after two checkouts in two tabs: the first is kept. The second is logged and audited as `billing.duplicate_subscription`, so a super admin can refund it in the Dodo dashboard.
- A super admin can still record money received another way (bank transfer, cash) on the platform console. It extends the period the same way it always did.

### Setting up Dodo Payments

1. Create a Dodo Payments business and complete verification. Start in **Test mode**: it is a full sandbox with test cards (for example `4242 4242 4242 4242`).
2. **Products:** create three **subscription** products, Starter, Standard and Pro:
   - recurring price in **USD**, matching `PLANS` ($10.99, $30, $80);
   - **billed monthly**.

   Dodo's guide warns that a subscription period equal to the payment frequency expires after one charge, so set the subscription period long (for example 20 years). Copy each `pdt_…` id.

3. **API key** (Developer → API Keys): test keys start `dodo_test_`, live keys `dodo_live_`.
4. **Webhook** (Developer → Webhooks):
   - URL: `https://<api host>/api/v1/webhooks/dodo`.
   - Events: all `subscription.*`, plus `payment.succeeded`, `payment.failed`, `payment.cancelled` and `payment.processing`.

   Copy the signing secret (`whsec_…`).

5. Set the environment:

   ```
   PAYMENTS_PROVIDER=dodo
   DODO_PAYMENTS_API_KEY=dodo_test_…
   DODO_PAYMENTS_WEBHOOK_KEY=whsec_…
   DODO_PAYMENTS_ENVIRONMENT=test_mode      # live_mode with a dodo_live_ key
   DODO_PRODUCT_STARTER=pdt_…
   DODO_PRODUCT_STANDARD=pdt_…
   DODO_PRODUCT_PRO=pdt_…
   ```

   The API refuses to start:
   - with `PAYMENTS_PROVIDER=dodo` and any of these missing;
   - with a key prefix that does not match `DODO_PAYMENTS_ENVIRONMENT`;
   - in production with the fake gateway.

6. Locally, Dodo's CLI (`dodo wh listen`) forwards test-mode webhooks to `localhost`. The dashboard's webhook **Testing** tab sends signed sample events.
7. Before the first clinic pays, run one full test-mode cycle from a super admin's test hospital:
   - checkout;
   - activation;
   - a plan change;
   - a declined renewal (Dodo's declining test card);
   - cancel.

   Then do the same in live mode with a real card.

**Development:** `PAYMENTS_PROVIDER=fake` (the default) moves no money. **Subscribe** returns straight to the billing page, and 3 seconds later the subscription is active and a first charge is recorded (with no trial left). The portal link is a placeholder.

### Still to confirm with Dodo

- That cards issued in Rwanda (Visa, Mastercard) are accepted for USD charges, and the fees (including the bank's foreign-currency fee for the clinic). Card coverage per country is not documented.
- Whether to turn on Dodo's adaptive pricing (shows clinics a local-currency price). The API records such charges at their USD settlement; check the first one.
- Whether checkout metadata (`hospital_id`, `plan`) is copied onto the subscription and its payments. The API also finds the hospital by subscription id and by Dodo customer id, so it does not depend on this.
- Tax: Dodo is merchant of record and adds tax where it applies. Check what Rwandan clinics see on their invoices (VAT/EBM).

## Platform console (super admins)

`/platform` lists every hospital with:

- its subscription state, plan and usage (doctors, and conversations this month);
- its admin;
- its last payment.

It also shows totals: hospitals by state, the monthly recurring revenue of paying hospitals, and the money collected in the last 30 days.

A hospital's page lets a super admin:

- change the plan, trial end and paid-until dates by hand;
- mark it as not billed;
- record a payment received outside the card subscription;
- suspend or reactivate the hospital. Suspended means nobody can sign in, patients can't reach it, and nothing is deleted.

Every change is audited.

## Decisions still open

- Prices, and whether longer periods get a discount.
- The terms of service and the data processing agreement shown at sign-up.
- Invoices or receipts with tax details (VAT/EBM), if clinics need them for their accounts.
- What happens to the data of hospitals that never go live, or stay paused for months. The retention rules apply to conversations only.
