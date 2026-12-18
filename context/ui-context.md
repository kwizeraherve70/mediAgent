# UI Context

## Design source

**No design file yet.** The theme below is proposed and awaits the developer's approval. Every screen is built mobile-first from this spec. Patient screens are optimised for phones, and dashboards for desktop (with a usable mobile fallback).

**Content rule:** every visible string comes from next-intl keys. Facts not yet confirmed (hospital names, contacts, emergency number) are shown as bracketed placeholders. The brief's sample names ("CityCare Hospital", "Dr. John Doe") are allowed only in seed and dev data, never in production copy.

## Theme

Calm, clinical, trustworthy: white surfaces on a cool-grey canvas, deep teal for primary actions and the brand, and semantic colours used only for status. There are no decorative gradients.

Tokens are defined once in `apps/web/src/styles/globals.css` (`@theme`). The default Tailwind palette is **disabled** there (`--color-*: initial`), so `bg-blue-500` and similar classes don't exist. Components use these tokens only, plus `white` and `black`.

| Role                                    | Token       | Hex       |
| --------------------------------------- | ----------- | --------- |
| **Primary**: buttons, links, active nav | `brand-700` | `#0F766E` |
| Primary hover / pressed                 | `brand-800` | `#115E59` |
| Primary subtle (selected rows, chips)   | `brand-50`  | `#F0FDFA` |
| Page background                         | `canvas`    | `#F8FAFC` |
| Cards, panels, inputs                   | `surface`   | `#FFFFFF` |
| Borders, dividers                       | `line`      | `#E2E8F0` |
| Body text                               | `ink`       | `#0F172A` |
| Muted text (7:1 on white)               | `ink-muted` | `#475569` |
| Success / `CONFIRMED`, `COMPLETED`      | `success`   | `#15803D` |
| Warning / `PENDING`, `HELD`             | `warning`   | `#B45309` |
| Danger / `CANCELLED`, `NO_SHOW`, errors | `danger`    | `#B91C1C` |
| Info / AI handoff                       | `info`      | `#1D4ED8` |

## Typography

| Role             | Font                        | Token          |
| ---------------- | --------------------------- | -------------- |
| Headings         | Plus Jakarta Sans (600/700) | `font-display` |
| Body, UI, tables | Inter (400/500/600)         | `font-sans`    |

- Load fonts with `next/font`, subset `latin` and `latin-ext`. Kinyarwanda and French need no extra glyph sets.
- Page h1: `text-2xl sm:text-3xl font-display font-bold`.
- Section h2: `text-lg sm:text-xl font-display font-semibold`.
- Body: `text-sm` in dashboards, `text-base` on patient screens. Times and numbers use `tabular-nums`.

## Radius, borders, shadow

- Buttons and inputs: `rounded-lg`. Badges: `rounded-full`.
- Cards: `rounded-xl border border-line bg-surface`, with no shadow by default. Use `shadow-sm` only for floating elements (popover, chat composer).
- Dialogs and sheets: `rounded-2xl`.

## Layout

- **Patient screens:** a single column `max-w-xl mx-auto px-4`, with a sticky bottom action bar on mobile.
- **Dashboards:** `AppShell` with a left sidebar (collapses to a drawer below `lg`), a top bar with the hospital name, locale switcher, and user menu, and content at `max-w-7xl px-4 lg:px-8`.
- Spacing scale: `gap-4` inside cards, `gap-6` between cards, `py-6` per page section.
- Tap targets are at least 44 px on patient screens.

## Components

Primitives (`components/ui/`, hand-written in shadcn style, with no shadcn CLI or Radix dependency yet): **Button** + `buttonClasses()` for links (variants `primary`/`secondary`/`ghost`/`danger`; sizes `sm`/`md`/`lg`; `loading`), **Input**, **Textarea**, **Select** (native), **Checkbox** (with label + hint), **Field** (label + hint + error; wires `id`, `aria-invalid`, `aria-describedby`), **Card**/`CardHeader`/`CardBody`, **Badge** (tones neutral/brand/success/warning/danger/info), **Alert** (info/success/danger; danger uses `role=alert`), **Dialog** (native `<dialog>`), **Table**/`Th`/`Td`, **Spinner**. Planned: Sheet, Tabs, Toast, Skeleton.

Composites (`components/common/`):

- **StatusBadge**: maps each appointment status to a semantic token. It always shows text, never colour alone. (built)
- **SlotPicker** (built, replaces the planned SlotCard list): a scrollable date strip with a per-day count, then time buttons grouped Morning / Afternoon / Evening, `aria-pressed` for the selection. In department ("first available") mode each time is labelled with the doctor. Used in patient booking, reception booking, and both reschedule dialogs.
- **AppointmentCard** (built, `features/appointments/`): patient-facing summary with actions (change time, cancel).
- **ConfirmBookingCard** (built): the summary before the final "Confirm" press, with the hold's countdown, the approval note when the doctor approves bookings, and "Change time" (releases the hold). Used by patient and reception booking; web chat reuses it in Phase 6.
- **ChatThread / ChatComposer / HandoffBanner / SlotChoices** (built, `features/chat/`): the thread (assistant left on `surface`, patient right on `brand-700`, emergency guidance as a `danger`-bordered bubble with an "Emergency" label, `aria-live="polite"`), a sticky composer (Enter sends, Shift+Enter new line, 1000 characters), the banner (reception asked / has taken over), and the free times from the last reply as tappable cards. `useChat` keeps the conversation in `sessionStorage` per hospital, reads the SSE reply stream, and keeps a live stream open (reception's lines arrive by themselves; messages are merged by id). Reception lines show a visible "Reception" label on an `info`-tinted bubble; SYSTEM lines (`STAFF_JOINED`, `STAFF_LEFT`, `CLOSED`) are centred muted notes, translated from their event code. `ChatComposer` takes `id`/`label`/`placeholder` so the inbox reuses it.
- **Reports** (built, `features/reports/`; method from the dataviz skill): one accent hue (`brand-700` bars on `brand-50` tracks; validated ≥ 3:1 against white; the app has no dark mode), text never in the bar colour. A filter row above everything (7 / 30 / 90-day presets with `aria-pressed`, From/To date inputs, Show); while reloading the previous figures stay at 60% opacity. `StatTile` KPI row (label, value, note). `ChartCard`: title, one-line definition, the chart, "Show as a table" (`<details>` + table). `BarList`: name · bar · figure on one baseline (ranked lists, or meter lists with `max={1}` for rates); below `sm` the bar drops under the name. `ColumnChart`: ≤ 24 px columns, 2 px gap, 4 px rounded top, the peak value labelled, axis labels every N. Every bar/column is focusable and shows a tooltip (value first, then the label and detail).
- **Inbox** (built, `features/inbox/`): list + conversation side by side from `lg` (list 22rem), one or the other below with a "All conversations" back button. View switcher = a button group with `aria-pressed` (Needs a person · All open · To review · Closed) plus a one-line hint per view. `ConversationBadges`: Emergency `danger`, "With {name}" `info`, handoff reason `warning`, Assistant `brand`, review flag `warning`, channel neutral. Staff thread: patient left on `surface`, assistant right on `brand-50`, reception right on `info/10`, guardrail lines with a `warning` border and label; each assistant line has a collapsed "n tools used" `<details>` audit (tool name, worked/failed + error, arguments as JSON). Actions: Take over (primary), Hand back (primary when yours), Mark reviewed, Close (ghost). A "Live / Reconnecting…" dot sits in the page header. WhatsApp conversations show the number (as the title when the patient has no name), "WhatsApp replies are possible until …" above the reply box, an info alert instead of the box once the 24-hour window has closed, and "Not delivered: …" in `danger` under a line that failed to send. A chat without a known patient (or with `IDENTITY_UNCLEAR`) has a secondary "Link to patient" button with a hint to confirm who is writing first; it opens a Dialog with the existing `PatientPicker` (search or register). A WhatsApp chat with neither patient nor number is titled "WhatsApp user (no number shown)". Phone calls (VOICE): no Take over button; a muted note explains transfers/callbacks instead of the reply box; titled by the caller's number; "Phone" badge. Admin hospital profile: "Vapi phone number ID" and "Reception number for transfers" (E.164) fields; a "WhatsApp phone number ID" field (digits; empty switches WhatsApp off). Notification log: "· WhatsApp" after the masked number.
- **DataTable**: sortable and paginated, for reception and admin lists (planned; Phase 4 lists use `Table`).
- **AppointmentsBoard** (built): a hospital-local day view (`DayNavigator`: previous / today / next / date input), doctor and status filters, per-status counts, and `AppointmentActions` per row (approve / decline, attended / no-show after the start, reschedule before the start, cancel).
- **WeekScheduleEditor**: working hours, breaks, and blocks for doctors.
- **EmptyState**, **ErrorState**, **LocaleSwitcher**.

## Navigation

- **Public header:** hospital name or logo, locale switcher, "My appointments".
- **Dashboard sidebar:** items depend on role (see the routes in `architecture-context.md`). The active item uses `bg-brand-50 text-brand-700`.

## Dashboard patterns (built in Phase 2)

- Every admin page is `AdminPage` (role gate + `PageHeader`) wrapping one feature component. Each data card handles loading, error-with-retry, and empty states (`components/common/States`).
- Forms use react-hook-form + zod. Save buttons show a pending state, and a result line (`Saved` or a translated error) appears beside them. API error codes map to `errors.<CODE>` messages.
- Lists are `Table`s in a `Card`. Row actions are ghost buttons with screen-reader-only context (e.g. "Edit: Cardiology").
- Weekly schedules use one fieldset per weekday with `type="time"` inputs, so the 12/24-hour display follows the browser locale. Validation errors name the day.
- Date-times are entered in the hospital timezone (`datetime-local`), with a note naming the zone, and converted to UTC before sending.

## Booking patterns (built in Phase 4)

- **Patient booking** (`/h/[slug]/book`): one step per screen with "Step n of 4" and a Back button; large tappable option rows (`min-h-16`); the slot step has a sticky bottom "Continue" bar on mobile. Email sign-in (6-digit code by email) happens inline after the slot is chosen, never as a separate page.
- **Hospital sub-header** on patient pages: hospital name, Book, My appointments, and Sign out when signed in.
- **Reception booking** is one page: a patient card (search or register inline), then department / doctor selects and the slot picker, then the confirm card.
- Destructive or time-changing actions open a `Dialog` that recaps the appointment (`AppointmentSummary`) before the action.
- The emergency line on the hospital page is a bracketed placeholder until the pilot clinic confirms it.

## Notification log (built in Phase 5)

- **Messages** (`/dashboard/reception/notifications`, reception + admin): a status filter, then a table of patient, message kind (with "Due …" for scheduled reminders or "Sent …"), appointment time, channel with the masked recipient, and a `NotificationStatusBadge` (Waiting / Sending / Sent / Failed / Not needed / Cancelled; text always shown). Messages for patients without an email show a "No email" badge (warning tone). Failed rows show the attempt count, the provider's reason in `text-danger`, and a "Send again" ghost button. The list refreshes every 30 s.

## Home page (built 2026-11-28)

`/` (`features/home/`) is for clinics deciding to join; patients are pointed to their hospital's own page. Built with the `frontend-design` skill's method (one bold element, everything else quiet) inside this theme.

- **Hero:** left-aligned headline (`text-4xl` → `lg:text-[3.5rem]`, max 16ch), the description, "Start a 30-day free trial" + "Staff sign in", a trial note, and (below a hairline) a note for patients. Schedule entries are tinted blocks with a 1 px border (`brand-700/25` booked, `warning/40` held), no side accent bars. Right: `ScheduleDemo`, one clinic morning booked from every channel and language.
- **The one animated moment** (`ScheduleDemo.module.css`, CSS only, no JS): 10:00 goes Free → Held (`warning`) → Booked, a note explains that a second WhatsApp request was offered 10:30, then 10:30 fills. Resting styles are the final state, so `prefers-reduced-motion` shows the finished schedule; transient layers are `aria-hidden`. No other entrance or hover animation on the page.
- **Sections** (separated by `border-t border-line`, `py-16 sm:py-24`): booking sequence as a timeline (dots on one line, across from `lg`); channel × language table (phone calls: no Kinyarwanda yet; RW/EN/FR codes below `sm`); staff roles as a `dl` beside a photo (see below); "It schedules. It does not give medical advice." on a `surface` band; plans from `PLANS` (comparison table from `md`, one block per plan below), the trial plan tinted `brand-50/60`; closing call on `brand-50`; footer with the privacy link.
- **Polished 2026-11-28 with impeccable:** side accent bars removed (detector clean), commitments capped at 40rem, staff text `text-base`, text selection themed app-wide (`::selection` = `brand-700` on white, in `globals.css` base layer), footer link underline offset.
- **Staff photo (added 2026-12-18):** `features/home/assets/clinic-staff.webp`, a nurse in teal scrubs on a hospital ward (CC0, Rawpixel, "Midwife, Franca, hospital Ghana", 1024 × 683, so keep it at or under about 520 px wide). Static import into `next/image` with `placeholder="blur"`, `aspect-[4/3]`, `rounded-xl border border-line`, `object-[60%_center]`. From `lg`: photo left (5fr), title and roles stacked right (6fr). Below `lg`: title, photo, roles. Alt text is `home.staff.photoAlt` in all three locales. The only photo on the page: keep the hero's `ScheduleDemo` as its one bold element.
- **Avoided on purpose:** eyebrow labels, three-card feature grids, gradients, `→` in buttons, invented stats, logos or testimonials.

## Sign-up page (redesigned 2026-12-18)

`/signup` lives in the `(onboarding)` route group: the auth header with `AuthLayout wide`, not the narrow card.

- **Layout:** from `lg`, `SignupAside` on the left (1fr) and the form in an `AuthCard` on the right (28rem). Below `lg`, the form comes first and the panel follows it. The form is first in the DOM on every width.
- **Side panel** (`features/auth/SignupAside.tsx`): a photo strip (`aspect-[12/5]`, `object-[center_25%]`, `lg` only; CC0 Rawpixel "Ethiopian health worker outside health facility", 1024 px wide), "What happens after you sign up" as numbered steps (1 = Create your account, marked "Now" with `aria-current="step"`, then the setup wizard's own `setup.steps.*.title`), and the trial summary built from `PLANS[TRIAL_PLAN]` (doctors, conversations, channels) plus "No card needed".
- **Form:** two `fieldset`s with legends ("Your clinic", "About you") and a hairline between them; fieldsets carry `min-w-0` (otherwise the address field forces them wider than the card on phones). The address field is labelled "Your booking page link" (plain words, no prefix box); its hint says what the link is for ("Patients open this link to book with you…") and, once filled, shows the full link (`{host}/h/{slug}`, host read in the browser). The password uses `InputGroup` with a show/hide button (`aria-pressed`, label changes). The terms checkbox label is normal weight. "Already have an account? Sign in" sits under the subtitle.
- `InputGroup` (`components/ui/Input.tsx`, input + a control at the end) draws the focus ring on the box (`has-[input:focus-visible]`), because the input's own ring would be clipped.

## Chat UI

- Assistant messages sit on the left on `surface`, patient messages on the right on `brand-700` with white text.
- Slots render as tappable cards (`SlotChoices`), not plain text lists. Tapping one sends "I would like {time} with {doctor}." as the patient's message.
- Booking always ends with `ConfirmBookingCard`, then a success state that shows a `StatusBadge` (`BookingSuccess`). In chat, "Confirm booking" and "Change time" send the patient's answer as a message, so the agent's code-enforced confirmation still applies.
- When the assistant needs the patient to sign in, the `EmailSignIn` card appears under the thread; after sign-in the page sends "I have confirmed my email."
- A persistent "Talk to a person" action is always visible.
- Replies arrive whole (the server checks them before anyone sees them); while waiting, a typing indicator shows what the assistant is doing ("Checking free times…") and respects `prefers-reduced-motion`.

## Forms

- Labels sit above inputs. Required fields are marked with `*` and an i18n "required" hint.
- Errors appear below the field in `text-danger`. On submit, focus moves to the first invalid field.
- Phone inputs are optional, empty by default with a `+250788123456` placeholder, and validated to E.164. Email is the patient's main contact (and login).
- Submit buttons show a pending state and prevent double submission.

## Accessibility

- Focus ring: `ring-2 ring-brand-700 ring-offset-2` on every interactive element.
- One h1 per page. Headings are in order.
- New chat messages and booking results are announced with `aria-live="polite"`.
- Text contrast is at least 4.5:1. `ink-muted` is not used on `canvas` for small text below 12 px.
