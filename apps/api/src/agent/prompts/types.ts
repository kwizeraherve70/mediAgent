/** Fixed patient-facing texts and language guidance for one locale. */
export interface LocalePack {
  /** How the model is told to write in this language. */
  languageNote: string;
  texts: {
    /** Shown instead of a model reply when emergency language is detected. Official wording pending. */
    emergency: string;
    /** Replaces a reply that slipped into medical advice. */
    medicalRefusal: string;
    /** When the model fails or loops. */
    fallback: string;
    /** Replaces a reply that claims a booking while the time is only held. */
    holdNotBooked: string;
    /** When the model fails after a tool already changed something (the cards show what). */
    actionDoneFallback: string;
  };
  /** Phone calls (Vapi). `{hospital}` is replaced with the hospital's name. */
  voice: {
    greeting: string;
    transferring: string;
    callback: string;
    goodbye: string;
    /** Spoken after the greeting: the call is stored; continuing means agreeing. Draft wording. */
    privacy: string;
  };
  /** Fixed texts of channels without a web page (WhatsApp). */
  messaging: {
    /** A photo, voice note, sticker… arrived: the assistant reads text only. */
    textOnly: string;
    /** The assistant is switched off; reception has been told. */
    unavailable: string;
    /** Introduces the free times listed under a reply. */
    freeTimes: string;
    /** System lines sent to the patient. */
    staffJoined: string;
    staffLeft: string;
    closed: string;
    /** Sent once before the first reply; `{url}` = the privacy page. Draft wording. */
    privacyNotice: string;
  };
}

/**
 * Emergency number: placeholder until the pilot clinic confirms the official wording
 * (`context/progress-tracker.md` → Open Questions).
 */
export const EMERGENCY_NUMBER = '[Emergency number — 912 to confirm with pilot clinic]';
