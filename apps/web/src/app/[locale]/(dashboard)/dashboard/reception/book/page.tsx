import { ReceptionBook } from '@/features/reception/ReceptionBook';

interface PageProps {
  searchParams: Promise<{ patientId?: string | string[] }>;
}

export default async function Page({ searchParams }: PageProps) {
  const { patientId } = await searchParams;
  const id = typeof patientId === 'string' && /^[0-9a-f-]{36}$/i.test(patientId) ? patientId : null;
  return <ReceptionBook patientId={id} />;
}
