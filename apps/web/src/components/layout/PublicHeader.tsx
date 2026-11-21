import { useTranslations } from 'next-intl';

import { LocaleSwitcher } from '@/components/common/LocaleSwitcher';
import { Link } from '@/i18n/navigation';

export function PublicHeader() {
  const t = useTranslations('common');

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 lg:px-8">
        <Link href="/" className="font-display text-lg font-bold text-brand-700">
          {t('appName')}
        </Link>
        <LocaleSwitcher />
      </div>
    </header>
  );
}
