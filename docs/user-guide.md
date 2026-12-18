# MediAgent AI: How to Use the App

This guide walks through the app on your own computer, role by role. It uses the sample data that comes with the project.

MediAgent AI lets patients book, move and cancel hospital appointments, either by chatting with an AI assistant or by filling in a booking form. Doctors manage their own hours. Receptionists watch the assistant and step in when needed. The assistant only does scheduling: it never gives medical advice.

---

## 1. Start the app

From the project folder:

```bash
pnpm infra:up      # starts the database, Redis and Mailpit (Docker)
pnpm dev           # starts the web app and the API
```

| What                 | Address                                   |
| -------------------- | ----------------------------------------- |
| Web app              | http://localhost:3000                     |
| API                  | http://localhost:4000/api/v1              |
| API health check     | http://localhost:4000/api/v1/health/ready |
| Mailpit (test inbox) | http://localhost:8025                     |

To stop everything, press `Ctrl+C` in the `pnpm dev` terminal, then run `pnpm infra:down`.

> **First time only:** run `pnpm install`, then `pnpm db:migrate` and `pnpm db:seed` to create the tables and the sample data below.

---

## 2. Test accounts

The seed creates these accounts. **Every staff password is `DevPassword123!`**

| Email                       | Role                      | What they can do                                                            |
| --------------------------- | ------------------------- | --------------------------------------------------------------------------- |
| `superadmin@mediagent.test` | Super Admin               | Sees every hospital, its plan and its usage                                 |
| `admin@citycare.test`       | Hospital Admin (CityCare) | Sets up the hospital, its departments, doctors and staff                    |
| `reception@citycare.test`   | Receptionist (CityCare)   | Appointments board, patient list, live chat inbox                           |
| `dr.doe@citycare.test`      | Doctor (CityCare)         | Daily schedule, availability, approves requests                             |
| `admin@hillside.test`       | Hospital Admin (Hillside) | A second hospital, used to check that hospitals can't see each other's data |

Sample hospitals: **CityCare Hospital** (`citycare`) and **Hillside Clinic** (`hillside`). CityCare already has Cardiology, Pediatrics and Dentistry departments, and Dr. Doe's weekly schedule is filled in.

Staff sign in at **http://localhost:3000/en/login**.

---

## 3. Languages

The app works in English, Kinyarwanda and French. The language is the first part of every web address:

- `http://localhost:3000/en/...` for English
- `http://localhost:3000/rw/...` for Kinyarwanda
- `http://localhost:3000/fr/...` for French

The assistant answers in whichever of these languages the patient writes in.

---

## 4. As a patient

Patients don't have passwords. They prove who they are with a **one-time code sent to their email**.

> ⚠️ **Codes go to a real inbox.** The current `.env` sends email through Gmail SMTP, so a patient must use an email address you can actually open. The seeded `patient@citycare.test` will never receive a code. If you want every email caught locally instead, point `SMTP_HOST`/`SMTP_PORT` at Mailpit (`localhost` / `1025`) and read the codes at http://localhost:8025.

### Hospital page

Open **http://localhost:3000/en/h/citycare**. It shows the hospital's details and departments, plus two ways to book.

### Book by chatting with the assistant

1. Click **Chat with assistant**, or go to `/en/h/citycare/chat`.
2. Say what you need, for example _"a dentist tomorrow morning"_ or _"heart specialist next Monday"_.
3. The assistant suggests a department and lists free times. Pick one. It's held for you for a few minutes.
4. Give your name and email, then enter the code you receive.
5. Check the summary and **confirm**. The appointment is either **Confirmed**, or **Pending** if the doctor has to approve it first.

To reach a person, type something like _"I want to talk to a human"_, or use the **talk to a human** option. Reception will see your chat. If you describe an emergency, the assistant gives emergency guidance and passes you to reception.

### Book with the form

Go to `/en/h/citycare/book` and follow the steps: **service, then doctor (or "First available"), then time, then email code, then your name, then confirm.**

### See, move or cancel your appointments

Go to `/en/h/citycare/appointments` and sign in with the email you booked with:

- **Change time** shows the same doctor's free times. Your old time is released only once the new one is confirmed.
- **Cancel** lets you give an optional reason. After the hospital's cancellation cut-off, you have to call the hospital instead.

You can also just ask the assistant: _"move my appointment"_ or _"cancel my appointment"_.

---

## 5. As a Hospital Admin

Sign in as `admin@citycare.test`. The **Overview** page shows a setup checklist and the **Go live** button. Patients can't find a hospital until it goes live.

| Page            | What you do there                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Setup**       | A step-by-step wizard for new hospitals (email, details, departments, doctors, go live)                                                              |
| **Hospital**    | Name, address, phone, email, opening hours                                                                                                           |
| **Departments** | The services patients choose from. Write clear descriptions, because the assistant uses them to match what patients ask for to the right department. |
| **Doctors**     | Add doctors, assign departments, set weekly hours, choose whether bookings need the doctor's approval                                                |
| **Holidays**    | Days the hospital is closed. No bookings are offered on these days.                                                                                  |
| **Policies**    | How far ahead patients can book, the latest time they can cancel, how long a time is held while a patient confirms                                   |
| **Staff**       | Invite receptionists, doctors and other admins by email                                                                                              |
| **Reports**     | Bookings, conversations and appointments over a period you choose                                                                                    |
| **Billing**     | Your plan (Starter / Standard / Pro), trial or paid-until date, usage, card payment                                                                  |

**A new hospital** can sign up on its own at `/en/signup`. The setup wizard then guides it through everything above.

---

## 6. As a Receptionist

Sign in as `reception@citycare.test`.

### Appointments board

The day's bookings across all doctors. You can filter by date, status and doctor. From here you can:

- **Approve** or **Decline** pending requests
- Mark a visit **Attended** or **No-show**
- **Reschedule** or **Cancel**

### New booking

For a patient who phones or walks in: **New booking**, then find or add the patient, then pick a doctor and time, then **Reserve this time**, then confirm.

### Patients

Search patient records and see their appointment history.

### Inbox (live chats)

Every chat the assistant is having, sorted into four tabs:

- **Needs a person**: patients waiting for reception, emergencies first
- **All open**: watch the assistant work
- **To review**: chats where a safety check changed a reply or something failed. Read them, then mark them reviewed.
- **Closed**

To step in, open a chat and click **Take over**. The assistant pauses and you reply yourself. When you've finished, hand the chat back to the assistant or close it.

### Notifications

Emails and WhatsApp messages sent to patients, and whether each one was delivered.

---

## 7. As a Doctor

Sign in as `dr.doe@citycare.test`.

- **My schedule**: the day's appointments. Mark each one **Attended** or **No-show**.
- **Booking requests**: approve or decline patients waiting for you.
- **Availability**: weekly working hours, breaks, and blocked dates (leave, conferences). Times you block disappear from booking straight away.

---

## 8. As the Super Admin

Sign in as `superadmin@mediagent.test` and open **Platform** (`/en/platform`). You'll see:

- All hospitals, with their subscription state, plan, number of doctors and conversations this month
- Monthly recurring revenue and money collected
- A page for each hospital, where you can change its plan or dates by hand, or mark it **Not billed** (for pilots and partners). Every change is written to the audit log.

---

## 9. A quick tour

This covers every role in about 10 minutes:

1. As the **patient**, book with Dr. Doe through `/en/h/citycare/chat`, using an email you can open.
2. As the **receptionist**, find the booking on the board and watch the chat in the **Inbox**.
3. As the **patient**, write _"I want to speak to a person"_ in a new chat.
4. As the **receptionist**, take the chat over in **Needs a person** and reply.
5. As the **doctor**, mark the appointment **Attended**.
6. As the **admin**, open **Reports** to see the booking counted.

---

## 10. Troubleshooting

| Problem                            | What to try                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A page won't load                  | Check the API health at http://localhost:4000/api/v1/health/ready. Both `database` and `redis` should say `up`. |
| `database: down` or `redis: down`  | Run `pnpm infra:up` and wait a few seconds                                                                      |
| Login fails                        | Re-run `pnpm db:seed` (it's safe to repeat), then use `DevPassword123!`                                         |
| No email code arrives              | Check the spam folder, check the SMTP settings in `.env`, or switch to Mailpit (see section 4)                  |
| The assistant doesn't reply        | `GROQ_API_KEY` in `.env` has to be valid                                                                        |
| The hospital page says "not found" | The hospital has to be **live**. Finish the admin setup and press **Go live**.                                  |
| "Online booking isn't open yet"    | The department has no doctors with working hours. Add them under **Doctors**.                                   |
| WhatsApp doesn't work              | `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` are empty. See `docs/whatsapp-templates.md`.             |

More reading: `docs/billing.md`, `docs/voice-setup.md`, `docs/operations.md`.
