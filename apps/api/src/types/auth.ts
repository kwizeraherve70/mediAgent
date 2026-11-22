import type { StaffRole } from '@mediagent/shared';

/** Who is calling — set by the `authenticate` middleware from the access token. */
export type AuthContext =
  | { type: 'staff'; userId: string; isSuperAdmin: boolean }
  | { type: 'patient'; patientId: string; hospitalId: string };

/** Which hospital the request acts on, and in what capacity — set by the `tenant` middleware. */
export interface TenantContext {
  hospitalId: string;
  role: StaffRole | 'SUPER_ADMIN' | 'PATIENT';
  /** The caller: a user id for staff and super admins, a patient id for patients. */
  actorId: string;
}

/** Request metadata recorded on sessions and audit entries. */
export interface RequestMeta {
  ip?: string | undefined;
  userAgent?: string | undefined;
}
