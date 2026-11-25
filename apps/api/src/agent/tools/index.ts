import type { StructuredToolInterface } from '@langchain/core/tools';

import { cancelAppointment } from './cancel-appointment';
import { confirmBooking } from './confirm-booking';
import { confirmCallerName } from './confirm-caller-name';
import type { AgentServices, AgentSession } from './context';
import { findDepartments } from './find-departments';
import { findDoctors } from './find-doctors';
import { getAvailableSlots } from './get-available-slots';
import { holdSlot } from './hold-slot';
import { lookupMyAppointments } from './lookup-my-appointments';
import { requestHuman } from './request-human';
import { rescheduleAppointment } from './reschedule-appointment';
import { savePatientName } from './save-patient-name';

export type { AgentServices, AgentSession, ToolLogEntry } from './context';

/**
 * The only actions the model can take. Built per turn, bound to the server-made session, so no
 * tool accepts a hospital or patient id from the model.
 */
export function createAgentTools(
  services: AgentServices,
  session: AgentSession,
): StructuredToolInterface[] {
  const voiceOnly = session.bookingChannel === 'VOICE' ? [confirmCallerName] : [];
  return [
    ...voiceOnly,
    findDepartments,
    findDoctors,
    getAvailableSlots,
    holdSlot,
    confirmBooking,
    lookupMyAppointments,
    rescheduleAppointment,
    cancelAppointment,
    savePatientName,
    requestHuman,
  ].map((make) => make(services, session));
}
