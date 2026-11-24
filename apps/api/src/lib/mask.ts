/** +250788123456 → +2507****456 (WhatsApp numbers in logs and the notification log). */
export function maskPhone(phone: string): string {
  if (phone.length <= 7) return '****';
  return `${phone.slice(0, 5)}****${phone.slice(-3)}`;
}

/** jane.doe@example.com → j***@example.com */
export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}
