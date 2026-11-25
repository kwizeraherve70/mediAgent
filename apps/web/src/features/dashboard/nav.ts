import {
  BarChart3,
  Building2,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  CalendarPlus,
  Contact,
  CreditCard,
  Globe2,
  ListChecks,
  Inbox,
  LayoutDashboard,
  Layers,
  MessageSquare,
  ShieldCheck,
  Stethoscope,
  Users,
  type LucideIcon,
} from 'lucide-react';

import type { StaffRole } from '@mediagent/shared';

export interface NavItem {
  href: string;
  labelKey:
    | 'overview'
    | 'hospital'
    | 'departments'
    | 'doctors'
    | 'staff'
    | 'holidays'
    | 'policies'
    | 'appointments'
    | 'newBooking'
    | 'patients'
    | 'notifications'
    | 'inbox'
    | 'mySchedule'
    | 'myAvailability'
    | 'reports'
    | 'setup'
    | 'billing'
    | 'platform';
  icon: LucideIcon;
}

const desk: NavItem[] = [
  { href: '/dashboard/reception', labelKey: 'appointments', icon: CalendarDays },
  { href: '/dashboard/reception/inbox', labelKey: 'inbox', icon: Inbox },
  { href: '/dashboard/reception/book', labelKey: 'newBooking', icon: CalendarPlus },
  { href: '/dashboard/reception/patients', labelKey: 'patients', icon: Contact },
  { href: '/dashboard/reception/notifications', labelKey: 'notifications', icon: MessageSquare },
];

const admin: NavItem[] = [
  { href: '/dashboard/admin', labelKey: 'overview', icon: LayoutDashboard },
  { href: '/dashboard/admin/reports', labelKey: 'reports', icon: BarChart3 },
  ...desk,
  { href: '/dashboard/admin/hospital', labelKey: 'hospital', icon: Building2 },
  { href: '/dashboard/admin/departments', labelKey: 'departments', icon: Layers },
  { href: '/dashboard/admin/doctors', labelKey: 'doctors', icon: Stethoscope },
  { href: '/dashboard/admin/staff', labelKey: 'staff', icon: Users },
  { href: '/dashboard/admin/holidays', labelKey: 'holidays', icon: CalendarOff },
  { href: '/dashboard/admin/policies', labelKey: 'policies', icon: ShieldCheck },
  { href: '/dashboard/admin/billing', labelKey: 'billing', icon: CreditCard },
  { href: '/dashboard/admin/setup', labelKey: 'setup', icon: ListChecks },
];

/** Super admins (Phase 12): the platform console, above any hospital they belong to. */
export const PLATFORM_NAV: NavItem[] = [{ href: '/platform', labelKey: 'platform', icon: Globe2 }];

export const NAV_BY_ROLE: Record<StaffRole, NavItem[]> = {
  HOSPITAL_ADMIN: admin,
  RECEPTIONIST: desk,
  DOCTOR: [
    { href: '/dashboard/doctor', labelKey: 'mySchedule', icon: CalendarDays },
    { href: '/dashboard/doctor/availability', labelKey: 'myAvailability', icon: CalendarClock },
  ],
};

export const HOME_BY_ROLE: Record<StaffRole, string> = {
  HOSPITAL_ADMIN: '/dashboard/admin',
  RECEPTIONIST: '/dashboard/reception',
  DOCTOR: '/dashboard/doctor',
};
