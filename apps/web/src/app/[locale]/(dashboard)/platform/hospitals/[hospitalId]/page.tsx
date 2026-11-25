import { PlatformHospital } from '@/features/platform/PlatformHospital';

export default async function Page({ params }: { params: Promise<{ hospitalId: string }> }) {
  const { hospitalId } = await params;
  return <PlatformHospital hospitalId={hospitalId} />;
}
