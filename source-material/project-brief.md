# MediAgent AI — Original Project Brief (read-only)

> Verbatim copy of the project description provided by the developer on 2026-11-21. Do not edit; record changes in `context/` instead.

An AI-powered appointment booking and patient communication platform for hospitals, clinics, and independent doctors.
Patients can interact with an AI assistant through a website, WhatsApp, or voice call to book appointments without needing to call the hospital.

## The problem you are solving
Many hospitals and clinics experience:
- Patients calling repeatedly to ask about available doctors.
- Receptionists manually managing appointment schedules.
- Double-booked appointments.
- Patients forgetting their appointments.
- Difficulty finding the right specialist.
- Patients waiting too long to get booking confirmation.
- Poor communication outside normal working hours.

## Your solution
An AI agent that can:
1. Understand what a patient wants.
2. Identify the appropriate department or doctor based on hospital-provided information.
3. Check real-time doctor availability.
4. Recommend available appointment slots.
5. Book appointments after patient confirmation.
6. Reschedule or cancel existing appointments.
7. Send appointment confirmations and reminders.
8. Transfer complicated requests to human receptionists.

Important: The AI should handle administrative scheduling, not diagnose diseases, prescribe medication, or independently decide what medical treatment a patient needs.

## Users
1. **Patient** — Chat with the AI assistant. Find doctors and specialists. Book appointments. Reschedule or cancel bookings. Receive reminders. View appointment history.
2. **Doctor** — Manage availability. Set working hours. View appointments. Approve or reject appointment requests if required. Block unavailable periods. View their daily schedule.
3. **Hospital administrator / receptionist** — Register doctors. Manage departments. Configure appointment policies. Manage patients and bookings. Monitor the AI assistant. Take over conversations when needed. View reports and analytics.

## Recommended technology stack
| Layer | Technologies | Purpose |
|---|---|---|
| Frontend | Next.js, React, TypeScript, Tailwind CSS | Patient booking interface, hospital dashboard, doctor dashboard |
| Backend API | Node.js, Express.js, TypeScript, REST API | Authentication, business logic, booking, scheduling, permissions |
| AI agent layer | LangChain.js, LangGraph.js, Groq / LLM, Vapi | Conversational intelligence, tool calling, voice interaction, workflow orchestration |
| Data and infrastructure | PostgreSQL, Prisma ORM, Supabase / Neon, Redis, Docker | Persistent data, concurrency control, background jobs, caching |
| External integrations | WhatsApp Cloud API, SMS, Email, ElevenLabs | Patient communication, voice, and notifications |

| Technology | Responsibility |
|---|---|
| Next.js | Frontend and patient-facing application |
| Express.js | Backend REST API |
| TypeScript | Type safety |
| PostgreSQL | Main relational database |
| Prisma | Database queries and migrations |
| LangGraph.js | AI agent orchestration |
| LangChain.js | LLM integration and tools |
| Groq | LLM inference |
| Redis | Temporary state, caching and job coordination |
| BullMQ | Background jobs and reminders |
| Vapi | Voice-based appointment booking |
| WhatsApp Cloud API | WhatsApp communication |
| Docker | Deployment and environment consistency |

Recommendation: Start with Next.js + Express + PostgreSQL + Prisma + LangGraph + Groq. Add Redis, WhatsApp, and Vapi when the core booking workflow works.
You don't need ChromaDB or pgvector for the first version. Appointment availability is structured relational data, not a vector-search problem.

## Core features and requirements

### Module A: Authentication and user management
| User | Permissions |
|---|---|
| SaaS Super Admin | Manage all hospitals and subscriptions |
| Hospital Admin | Manage their hospital |
| Receptionist | Manage patients and appointments |
| Doctor | Manage personal schedule and appointments |
| Patient | Book and manage their appointments |

Requirements: Sign up and login. Password hashing with bcrypt or Argon2. JWT access tokens and refresh tokens. Role-based access control (RBAC). Organization-based access control. Password reset. Email or phone verification.

### Module B: Hospital management
Each hospital should have its own workspace. Create hospital profile. Hospital name, address, contact information. Departments (Cardiology, Pediatrics, Dentistry, etc.). Register doctors. Assign doctors to departments. Set appointment duration. Configure booking rules. Configure holidays and operating hours.

### Module C: Doctor management
Example profile: Dr. John Doe — Cardiologist · Heart Department — Available for booking.
| Setting | Value |
|---|---|
| Working days | Monday–Friday |
| Working hours | 08:00–17:00 |
| Appointment duration | 30 minutes |
| Break | 12:00–13:00 |
| Maximum daily bookings | 15 |
| Booking notice | 2 hours |

Doctors should be able to: Set their availability. Configure working hours. Add breaks. Block unavailable dates. View upcoming appointments. Change appointment status.

### Module D: Appointment management
Checking available slots. Creating appointments. Confirming appointments. Cancelling appointments. Rescheduling appointments. Preventing double bookings. Tracking appointment status. Maintaining appointment history.
Statuses: PENDING, CONFIRMED, CANCELLED, COMPLETED, NO_SHOW.

Critical requirement — prevent double booking. Two patients asking for the same 10:00 slot with the same doctor must not both receive confirmation. Needed:
1. A deterministic availability service.
2. Database-level protection against overlapping appointments.
3. Transactions when reserving slots.
4. Temporary slot holds if you introduce a confirmation step.
5. Proper handling of concurrent requests.
PostgreSQL should be the ultimate authority on whether a booking succeeds.

### Module E: Patient management
Full name. Phone number. Email (optional). Date of birth where necessary. Preferred communication channel. Appointment history. Hospital-specific patient identifier.
Avoid collecting medical records or detailed health information in the initial MVP unless the hospital genuinely needs it.

### Module F: Notifications
| Event | Notification |
|---|---|
| Appointment booked | Confirmation |
| Appointment rescheduled | Updated appointment details |
| Appointment cancelled | Cancellation confirmation |
| 24 hours before | Reminder |
| 1 hour before | Reminder |
| Doctor unavailable | Rescheduling instructions |

Tools: Email: Resend. SMS: a suitable SMS provider available in Rwanda. WhatsApp: WhatsApp Cloud API. Background processing: Redis + BullMQ.
Do not send notifications directly inside the main booking request. Queue them after a successful booking so that a temporary messaging-provider failure doesn't undo a confirmed appointment.

## Designing the AI agent
Use LangGraph.js to build an agent that can call backend functions as tools. Do not give the LLM direct database access. Instead, expose carefully controlled tools.

### Example patient conversation (illustrative)
- Assistant: Hello! Welcome to CityCare Hospital. How can I help you today?
- Patient: I want to book an appointment with a heart specialist.
- Assistant: Of course! We have cardiologists available. Would you prefer an appointment today or tomorrow?
- Patient: Tomorrow morning.
- Assistant: I found these available appointments: 09:00 AM — Dr. John Doe; 10:30 AM — Dr. Alice Smith; 11:00 AM — Dr. John Doe. Which one would you prefer?
- Patient: 10:30 AM.
- Assistant: Great! Please provide your name and phone number so I can arrange the appointment.
- Patient: My name is Peter and my number is ...
- Assistant: Your appointment details are ready. Before I confirm, do you authorize me to book this appointment?
- Result: Appointment confirmed — 10:30 AM, Dr. Alice Smith · Cardiology, CityCare Hospital — CONFIRMED.
