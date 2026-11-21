export const CHANNELS = ['WEB_FORM', 'WEB_CHAT', 'WHATSAPP', 'VOICE', 'RECEPTION'] as const;
export type Channel = (typeof CHANNELS)[number];
