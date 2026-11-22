import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { Locale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import type { ReactNode } from 'react';

import { PatientProviders } from '@/components/providers/PatientProviders';
import { HospitalNav } from '@/features/patient-session/HospitalNav';
import { getPublicHospital } from '@/lib/api/public-hospital';

interface HospitalLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string; slug: string }>;
}

export async function generateMetadata({ params }: HospitalLayoutProps): Promise<Metadata> {
  const hospital = await getPublicHospital((await params).slug);
  return hospital ? { title: hospital.name } : {};
}

/** A hospital's public pages: loads its profile once and starts the patient session. */
export default async function HospitalLayout({ children, params }: HospitalLayoutProps) {
  const { locale, slug } = await params;
  setRequestLocale(locale as Locale);
  const hospital = await getPublicHospital(slug);
  if (!hospital) notFound();

  return (
    <PatientProviders hospital={hospital}>
      <HospitalNav />
      <div className="mx-auto max-w-xl px-4 py-6">{children}</div>
    </PatientProviders>
  );
}
