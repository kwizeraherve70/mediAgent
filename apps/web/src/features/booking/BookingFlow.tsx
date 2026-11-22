'use client';

import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

import type { AppointmentDto, SlotDto } from '@mediagent/shared';

import { ConfirmBookingCard } from '@/components/common/ConfirmBookingCard';
import { ErrorState, LoadingState } from '@/components/common/States';
import { useErrorMessage } from '@/components/common/useErrorMessage';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { useConfirmHold, useCreateHold, useReleaseHold } from '@/features/appointments/api';
import { PatientNameForm } from '@/features/patient-session/PatientNameForm';
import { usePatientSession } from '@/features/patient-session/PatientSessionProvider';
import { PhoneSignIn } from '@/features/patient-session/PhoneSignIn';
import { ApiError } from '@/lib/api/client';

import { useDirectory } from './api';
import { BookingSuccess } from './BookingSuccess';
import { DepartmentStep, OTHER_DEPARTMENT } from './DepartmentStep';
import { ANY_DOCTOR, DoctorStep } from './DoctorStep';
import { SlotStep } from './SlotStep';

type Step = 'department' | 'doctor' | 'slot' | 'identify' | 'name' | 'review' | 'done';

const STEP_NUMBER: Record<Step, number> = {
  department: 1,
  doctor: 2,
  slot: 3,
  identify: 4,
  name: 4,
  review: 4,
  done: 4,
};

/**
 * Manual booking without AI: department → doctor → slot → phone code → (name) → confirm.
 * The slot is held (a few minutes) as soon as the patient is identified, then confirmed.
 */
export function BookingFlow() {
  const t = useTranslations('booking');
  const errorMessage = useErrorMessage();
  const { hospital, scope, state } = usePatientSession();
  const directory = useDirectory(hospital.slug);
  const createHold = useCreateHold(scope);
  const confirmHold = useConfirmHold(scope);
  const releaseHold = useReleaseHold(scope);

  const [step, setStep] = useState<Step>('department');
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [doctorId, setDoctorId] = useState<string | null>(null);
  const [slot, setSlot] = useState<SlotDto | null>(null);
  const [hold, setHold] = useState<AppointmentDto | null>(null);
  const [confirmed, setConfirmed] = useState<AppointmentDto | null>(null);
  const [holdError, setHoldError] = useState<unknown>(null);
  // One idempotency key per chosen slot, so a retried request can't create a second hold.
  const holdKeys = useRef(new Map<string, string>());

  if (directory.isPending) return <LoadingState />;
  if (directory.isError) {
    return <ErrorState error={directory.error} onRetry={() => void directory.refetch()} />;
  }
  const { departments, doctors } = directory.data;
  const doctorById = new Map(doctors.map((d) => [d.id, d]));

  const placeHold = async (chosen: SlotDto) => {
    setHoldError(null);
    const slotKey = `${chosen.doctorId}|${chosen.startsAt}`;
    const key = holdKeys.current.get(slotKey) ?? crypto.randomUUID();
    holdKeys.current.set(slotKey, key);
    try {
      const created = await createHold.mutateAsync({
        input: { doctorId: chosen.doctorId, startsAt: chosen.startsAt, channel: 'WEB_FORM' },
        idempotencyKey: key,
      });
      setHold(created);
      setStep(created.patientName ? 'review' : 'name');
    } catch (error) {
      setHoldError(error);
      setStep('slot');
      if (error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE') setSlot(null);
    }
  };

  const continueFromSlot = () => {
    if (!slot) return;
    if (state.status === 'authenticated') void placeHold(slot);
    else setStep('identify');
  };

  const changeSlot = () => {
    if (hold && hold.status === 'HELD') releaseHold.mutate(hold.id);
    setHold(null);
    setSlot(null);
    confirmHold.reset();
    setStep('slot');
  };

  const confirm = async () => {
    if (!hold) return;
    try {
      setConfirmed(await confirmHold.mutateAsync(hold.id));
      setHold(null);
      setStep('done');
    } catch {
      // Shown by ConfirmBookingCard through confirmHold.error.
    }
  };

  const restart = () => {
    setStep('department');
    setDepartmentId(null);
    setDoctorId(null);
    setSlot(null);
    setConfirmed(null);
    confirmHold.reset();
  };

  const back: Partial<Record<Step, () => void>> = {
    doctor: () => setStep('department'),
    slot: () => setStep('doctor'),
    identify: () => setStep('slot'),
  };

  const doctorLabel = (id: string) => doctorById.get(id)?.fullName ?? '';
  const chosenDoctor = doctorId && doctorId !== ANY_DOCTOR ? doctorById.get(doctorId) : undefined;

  return (
    <div className="flex flex-col gap-6">
      {step !== 'done' && (
        <div className="flex items-center justify-between gap-4">
          {back[step] ? (
            <Button variant="ghost" size="sm" onClick={back[step]}>
              <ArrowLeft aria-hidden="true" className="size-4" />
              {t('back')}
            </Button>
          ) : (
            <span />
          )}
          <p className="text-sm text-ink-muted">
            {t('stepOf', { step: STEP_NUMBER[step], total: 4 })}
          </p>
        </div>
      )}

      {step === 'department' && (
        <DepartmentStep
          departments={departments}
          doctors={doctors}
          onSelect={(id) => {
            setDepartmentId(id);
            setDoctorId(null);
            setSlot(null);
            setStep('doctor');
          }}
        />
      )}

      {step === 'doctor' && (
        <DoctorStep
          doctors={doctors.filter((d) =>
            departmentId === OTHER_DEPARTMENT
              ? d.departmentId === null
              : d.departmentId === departmentId,
          )}
          allowAny={departmentId !== OTHER_DEPARTMENT}
          onSelect={(id) => {
            setDoctorId(id);
            setSlot(null);
            setStep('slot');
          }}
        />
      )}

      {step === 'slot' && doctorId && (
        <>
          {holdError ? (
            <Alert tone="danger">
              {holdError instanceof ApiError && holdError.code === 'SLOT_UNAVAILABLE'
                ? t('slotTaken')
                : errorMessage(holdError)}
            </Alert>
          ) : null}
          <SlotStep
            slug={hospital.slug}
            timeZone={hospital.timezone}
            params={doctorId === ANY_DOCTOR && departmentId ? { departmentId } : { doctorId }}
            heading={chosenDoctor ? chosenDoctor.fullName : t('anyDoctor')}
            selected={slot}
            onSelect={setSlot}
            {...(doctorId === ANY_DOCTOR && { doctorLabel })}
            onContinue={continueFromSlot}
            continuing={createHold.isPending}
          />
        </>
      )}

      {step === 'identify' && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold">{t('identifyTitle')}</h2>
              <p className="mt-1 text-base text-ink-muted">{t('identifyDescription')}</p>
            </div>
            {createHold.isPending ? (
              <LoadingState />
            ) : (
              <PhoneSignIn onSignedIn={() => slot && void placeHold(slot)} />
            )}
          </CardBody>
        </Card>
      )}

      {step === 'name' && hold && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <h2 className="font-display text-lg font-semibold">{t('nameTitle')}</h2>
            <PatientNameForm
              onSaved={(profile) => {
                setHold({ ...hold, patientName: profile.fullName });
                setStep('review');
              }}
            />
          </CardBody>
        </Card>
      )}

      {step === 'review' && hold && (
        <ConfirmBookingCard
          hold={hold}
          timeZone={hospital.timezone}
          confirming={confirmHold.isPending}
          error={confirmHold.error}
          onConfirm={() => void confirm()}
          onChange={changeSlot}
        />
      )}

      {step === 'done' && confirmed && (
        <BookingSuccess
          appointment={confirmed}
          timeZone={hospital.timezone}
          onBookAnother={restart}
        />
      )}
    </div>
  );
}
