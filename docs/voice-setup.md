# Voice (Vapi) — go-live checklist

The phone assistant is built and tested with simulated Vapi requests. It has not taken a real call yet, because the Vapi account has no phone number (checked 2026-11-24). Follow these steps to connect a real line and make the first test call.

## How it works

1. Someone calls the hospital's number in Vapi. Vapi asks our **Server URL** which assistant to run (`assistant-request`).
2. The API finds the hospital by the Vapi phone number id and opens a voice conversation for the call. It answers with an assistant whose "custom LLM" is our own endpoint: `<PUBLIC_API_URL>/api/v1/voice/llm/<signed-call-token>`. That endpoint is protected by the signed token, so it does not depend on Vapi attaching credentials.
3. Each time the caller speaks, Vapi sends the transcript to that endpoint. The same agent as the web chat and WhatsApp answers, with the same guardrails and booking tools, and the reply is streamed back for Vapi to speak.
4. **Identity:** the caller ID points to at most one patient, and the caller must say their full name (`confirmCallerName`, two tries). Unknown callers can still hear departments and free times. Anything personal goes to reception.
5. **People:** if the hospital has a transfer number, the call is transferred there (`transferCall`). Otherwise the assistant says reception will call back, and the call shows in the inbox.
6. **Language:** English and French. Vapi lists no Kinyarwanda speech recognition or voice, so Kinyarwanda callers are transferred or called back.
7. When the call ends, the conversation is closed and shows "The call ended".

## Steps

1. **Public HTTPS URL for the API.** Use the production domain, or a temporary tunnel for a test (for example `cloudflared tunnel --url http://localhost:4000`). Set `PUBLIC_API_URL` to it, without a trailing path.
2. **Secret.** `VAPI_WEBHOOK_SECRET` (already in `.env`). The API logs `voice: "vapi"` at startup when both values are set.
3. **Phone number in Vapi.** Go to Dashboard → Phone Numbers. Buy or import a number; a Rwandan number for the pilot, via an imported Twilio or Vonage line or SIP.
   - **Assistant:** leave it empty, so Vapi asks our Server URL.
   - **Server URL:** `<PUBLIC_API_URL>/api/v1/webhooks/vapi`.
   - **Credential:** a custom credential that sends the secret as `X-Vapi-Secret: <VAPI_WEBHOOK_SECRET>` (or as a Bearer token).
4. **Hospital.** Go to Admin → Hospital profile:
   - "Vapi phone number ID": the id shown in Vapi for that number.
   - "Reception number for transfers": E.164, e.g. `+2507…`. Leave it empty for callback mode.
5. **Test call.** Call the number. You should hear "Hello, this is the appointment assistant of …". Then try each of these:
   - Ask which departments there are. You should get a short spoken answer.
   - Ask for free times tomorrow morning. You should hear at most three times.
   - Call from the phone number of a patient on file, say their name, and ask for their appointments. Then say a wrong name: after two tries you should be offered reception.
   - Say "I want to talk to a person". You should be transferred, or told reception will call back.
   - Say an emergency phrase. You should hear the emergency guidance, then be transferred.
   - Hang up. The inbox should show the call with "The call ended".
6. **Check in the inbox.** The call is listed by the caller's number with a "Phone" badge, and its tool-call audit is visible.

## Not verified yet (needs the first real call)

- Whether Vapi appends `/chat/completions` to the custom-LLM URL. Both paths are served.
- That Vapi performs a transfer when the custom LLM streams a `transferCall` tool call. This follows Vapi's sample code, not a spec. If it doesn't, `transfer-destination-request` is also answered.
- Vapi's timeout for a custom-LLM reply. Our turns usually take 2 to 6 s, and up to 90 s in the worst case.
- How well speech recognition handles Rwandan names and accents in English and French. The name check needs every word of the registered name.
- Voice quality of `openai`/`alloy` in French. `VAPI_VOICE_PROVIDER` / `VAPI_VOICE_ID` can change it.
