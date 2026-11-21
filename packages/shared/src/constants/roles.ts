/** Hospital-scoped staff roles. SUPER_ADMIN is a platform flag on the user, not a membership role. */
export const STAFF_ROLES = ['HOSPITAL_ADMIN', 'RECEPTIONIST', 'DOCTOR'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
