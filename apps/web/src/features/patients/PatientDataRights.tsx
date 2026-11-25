'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import type { PatientDto } from '@mediagent/shared';

import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { useCurrentHospital } from '@/features/auth/useCurrentHospital';
import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';

/**
 * Consent status, and the patient's rights (Law No. 058/2021) for admins: a copy of their data,
 * and erasure (anonymises the record, deletes their chats; refused while they have upcoming
 * appointments).
 */
export function PatientDataRights({
  patient,
  onErased,
}: {
  patient: PatientDto;
  onErased: () => void;
}) {
  const t = useTranslations('patients.rights');
  const locale = useLocale();
  const errorMessage = useErrorMessage();
  const { isAdmin } = useCurrentHospital();
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const download = useMutation({
    mutationFn: async () => {
      const data = await api<unknown>(`${base}/patients/${patient.id}/export`);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `patient-${patient.id}.json`;
      link.click();
      URL.revokeObjectURL(url);
    },
  });
  const erase = useMutation({
    mutationFn: () =>
      api(`${base}/patients/${patient.id}/erase`, { method: 'POST', body: { confirm: true } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['patients', hospitalId] });
      onErased();
    },
  });

  const consent = patient.privacyConsentAt
    ? t('consentGiven', {
        when: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
          new Date(patient.privacyConsentAt),
        ),
      })
    : t('consentMissing');

  return (
    <section
      aria-labelledby="patient-data-rights"
      className="mt-6 flex flex-col gap-3 border-t border-line pt-4"
    >
      <h3 id="patient-data-rights" className="text-sm font-semibold text-ink">
        {t('title')}
      </h3>
      <p className="text-sm text-ink-muted">{consent}</p>
      {isAdmin && !patient.erased && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={download.isPending}
              onClick={() => download.mutate()}
            >
              <Download aria-hidden="true" className="size-4" />
              {t('download')}
            </Button>
            {!confirming && (
              <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>
                <Trash2 aria-hidden="true" className="size-4" />
                {t('erase')}
              </Button>
            )}
          </div>
          {confirming && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-lg border border-danger/40 bg-danger/5 p-3"
            >
              <p className="text-sm text-ink">{t('eraseWarning')}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  loading={erase.isPending}
                  onClick={() => erase.mutate()}
                >
                  {t('eraseConfirm')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                  {t('cancel')}
                </Button>
              </div>
            </div>
          )}
          {download.isError && <Alert tone="danger">{errorMessage(download.error)}</Alert>}
          {erase.isError && <Alert tone="danger">{errorMessage(erase.error)}</Alert>}
        </>
      )}
    </section>
  );
}
