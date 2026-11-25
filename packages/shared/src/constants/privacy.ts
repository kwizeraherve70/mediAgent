/**
 * The privacy notice patients agree to (Law No. 058/2021). Bump the version whenever the notice
 * text changes: patients are then asked again. The text itself is a placeholder until legal
 * confirms it ([Privacy notice text to confirm]).
 */
export const PRIVACY_NOTICE_VERSION = '2026-11-25-draft';

export const CONSENT_CHANNELS = ['WEB', 'WHATSAPP', 'VOICE', 'RECEPTION'] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];
