import { type Locale } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { use } from 'react';

import {
  Channels,
  ClosingCall,
  Hero,
  HomeFooter,
  HowItWorks,
  Limits,
  Plans,
  Staff,
} from '@/features/home/HomeSections';

interface HomePageProps {
  params: Promise<{ locale: string }>;
}

/** The platform's home page, for clinics deciding to join. Hospital pages live at /h/[slug]. */
export default function HomePage({ params }: HomePageProps) {
  const { locale } = use(params);
  // [locale]/layout.tsx has already rejected unsupported locales with notFound().
  setRequestLocale(locale as Locale);

  return (
    <>
      <Hero />
      <HowItWorks />
      <Channels />
      <Staff />
      <Limits />
      <Plans />
      <ClosingCall />
      <HomeFooter />
    </>
  );
}
