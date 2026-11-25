# Plans, sign-up and billing

How hospitals join MediAgent, what each plan includes, and how payments work. Written 2026-11-25 (Phase 12). Prices are placeholders until the business confirms them.

## Plans

| Plan     | Price / month (draft) | Doctors   | Assistant conversations / month | Channels                  |
| -------- | --------------------- | --------- | ------------------------------- | ------------------------- |
| Starter  | 30,000 RWF            | 5         | 500                             | Web chat                  |
| Standard | 90,000 RWF            | 20        | 2,000                           | Web chat, WhatsApp        |
| Pro      | 250,000 RWF           | Unlimited | 10,000                          | Web chat, WhatsApp, phone |

- Reception booking, the dashboards, email notifications and reports are in every plan.
- A conversation counts in the month it started, in the hospital's time zone. Conversations past the month's allowance go to reception: the web chat asks the patient to call, and WhatsApp messages land in the inbox. Conversations from earlier months carry on.
- The values are in `packages/shared/src/constants/plans.ts`. Changing a price there changes it everywhere, including what Paypack charges.

## Subscription states

The state is computed from the dates on the hospital. It is never stored, so nothing has to run for it to change.

| State      | When                                                             | Effect                                                             |
| ---------- | ---------------------------------------------------------------- | ------------------------------------------------------------------ |
| Not billed | `billingExempt` (seed and pilot hospitals, set by a super admin) | Everything on                                                      |
| Free trial | Before the trial ends (30 days of Standard after sign-up)        | Everything on                                                      |
| Active     | Before `paidUntil`                                               | Everything on                                                      |
| Ended      | Up to 7 days after the trial or paid period ends (grace)         | Everything on, with a banner and an email                          |
| Paused     | After that                                                       | The assistant (every channel) and patients' online booking are off |

When a hospital is paused:

- Staff keep full access.
- Reception keeps booking, and existing appointments and reminders continue.
- The web chat tells patients to call the hospital, and shows its number.
- WhatsApp messages get the "unavailable" note and go to the inbox.
- Phone callers are transferred to reception, or promised a callback.
- Paying switches everything back on at once.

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

## Payments (Paypack: MTN MoMo and Airtel Money)

The admin opens **Plan & billing**, picks a plan and 1, 3 or 6 months, and enters an MTN (078/079) or Airtel (072/073) number. Paypack sends a prompt to that phone and the payer approves it with their PIN. The page checks every 3 seconds. When the payment succeeds:

- the plan changes;
- the paid period is extended from whichever is later: now, the current paid period, or the trial end. Paying early loses nothing;
- the admins get a receipt by email.

A result can arrive in three ways. Whichever comes first applies, exactly once:

1. **Webhook:** `POST /api/v1/webhooks/paypack`, signed with `X-Paypack-Signature`.
2. **The admin's page asking:** each check asks Paypack about the payment.
3. **The `billing-sweep` job, every 2 minutes:** it asks about payments still pending after a minute, and marks them "no answer" after 30 minutes. A success that arrives later still counts, because the money was taken.

A hospital can have only one payment waiting at a time. A super admin can also record money received another way (bank transfer, cash) on the platform console. It extends the period the same way.

### Setting up Paypack

1. Create a merchant account at <https://payments.paypack.rw> and an **application** with cash-in rights. Copy the client id and secret. The secret is shown only once.
2. In the application, configure the webhook:
   - URL: `https://<api host>/api/v1/webhooks/paypack`.
   - Mode: **Production**.
   - Status: Active.

   Copy the webhook secret. Paypack checks the URL with a `HEAD` request first; the API answers 200 once the secret is set.

3. Set the environment:

   ```
   PAYMENTS_PROVIDER=paypack
   PAYPACK_CLIENT_ID=…
   PAYPACK_CLIENT_SECRET=…
   PAYPACK_WEBHOOK_SECRET=…
   PAYPACK_WEBHOOK_MODE=production   # must match the webhook's mode on the dashboard
   ```

4. Make a real 100 RWF test payment from a super admin's test hospital before the first clinic pays. Paypack documents no sandbox, and its "Development" mode may still move money: confirm with Paypack.

Without `PAYPACK_WEBHOOK_SECRET` the webhook is off (404) and payments settle by polling. The API refuses to start in production with the fake gateway.

**Development:** `PAYMENTS_PROVIDER=fake` (the default) moves no money. Each request succeeds 5 seconds after it is made. Numbers ending in `0000` are declined, and numbers ending in `9999` never answer (they expire after 30 minutes).

### Still to confirm with Paypack

- Minimum and maximum amounts per transaction, and their fees. The `fee` they report is stored on the payment.
- Whether the `expires` field of the token response is a timestamp. The API renews tokens after 12 minutes either way.
- Whether a repeated `Idempotency-Key` returns the first transaction or an error. The key is the payment id, and the API never resends it.
- The refresh path: their docs show both `/auth/agents/refresh/{token}` and `/auth/refresh/{token}`. The API uses the first and signs in again if it fails.

## Platform console (super admins)

`/platform` lists every hospital with:

- its subscription state, plan and usage (doctors, and conversations this month);
- its admin;
- its last payment.

It also shows totals: hospitals by state, the monthly recurring revenue of paying hospitals, and the money collected in the last 30 days.

A hospital's page lets a super admin:

- change the plan, trial end and paid-until dates by hand;
- mark it as not billed;
- record a payment received outside mobile money;
- suspend or reactivate the hospital. Suspended means nobody can sign in, patients can't reach it, and nothing is deleted.

Every change is audited.

## Decisions still open

- Prices, and whether longer periods get a discount.
- The terms of service and the data processing agreement shown at sign-up.
- Invoices or receipts with tax details (VAT/EBM), if clinics need them for their accounts.
- What happens to the data of hospitals that never go live, or stay paused for months. The retention rules apply to conversations only.
