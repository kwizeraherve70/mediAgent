import type { Request, RequestHandler, Response } from 'express';

import {
  acceptInvitationSchema,
  forgotPasswordSchema,
  patientOtpRequestSchema,
  patientOtpVerifySchema,
  resetPasswordSchema,
  signupSchema,
  staffLoginSchema,
  updatePatientProfileSchema,
  verifyEmailSchema,
  type AccessTokenResponse,
} from '@mediagent/shared';

import { getPatientAuth, getStaffAuth } from '@/middleware/guards';
import type { RequestMeta } from '@/types/auth';

import { REFRESH_COOKIES, type CookieWriter, type RefreshCookie } from './cookies';
import type { PatientAuthService } from './patient.service';
import type { IssuedSession, SessionService } from './session.service';
import type { StaffAuthService } from './staff.service';

function metaOf(req: Request): RequestMeta {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}

function readCookie(req: Request, cookie: RefreshCookie): string | undefined {
  const value: unknown = req.cookies?.[cookie.name];
  return typeof value === 'string' ? value : undefined;
}

export function createAuthController(deps: {
  staff: StaffAuthService;
  patients: PatientAuthService;
  sessions: SessionService;
  cookies: CookieWriter;
}) {
  const { staff, patients, sessions, cookies } = deps;

  /** Puts the refresh token in its cookie and returns only the access token in the body. */
  function respondWithSession(
    res: Response,
    cookie: RefreshCookie,
    session: IssuedSession,
    extra: Record<string, unknown> = {},
  ) {
    cookies.set(res, cookie, session.refreshToken, session.refreshExpiresAt);
    const body: AccessTokenResponse = {
      accessToken: session.accessToken,
      tokenType: 'Bearer',
      expiresIn: session.expiresIn,
    };
    res.json({ ...body, ...extra });
  }

  // ---------- staff ----------
  const login: RequestHandler = async (req, res) => {
    const input = staffLoginSchema.parse(req.body);
    const session = await staff.login(input.email, input.password, metaOf(req));
    respondWithSession(res, REFRESH_COOKIES.staff, session);
  };

  const signup: RequestHandler = async (req, res) => {
    const { session, hospitalId } = await staff.signup(signupSchema.parse(req.body), metaOf(req));
    res.status(201);
    respondWithSession(res, REFRESH_COOKIES.staff, session, { hospitalId });
  };

  const refresh: RequestHandler = async (req, res) => {
    const cookie = REFRESH_COOKIES.staff;
    try {
      const session = await sessions.rotate(readCookie(req, cookie), 'STAFF', metaOf(req));
      respondWithSession(res, cookie, session);
    } catch (error) {
      cookies.clear(res, cookie);
      throw error;
    }
  };

  const logout: RequestHandler = async (req, res) => {
    await sessions.revoke(readCookie(req, REFRESH_COOKIES.staff));
    cookies.clear(res, REFRESH_COOKIES.staff);
    res.status(204).end();
  };

  const me: RequestHandler = async (req, res) => {
    res.json(await staff.profile(getStaffAuth(req).userId));
  };

  const forgotPassword: RequestHandler = async (req, res) => {
    const input = forgotPasswordSchema.parse(req.body);
    await staff.forgotPassword(input.email, metaOf(req));
    res.status(202).json({ status: 'accepted' });
  };

  const resetPassword: RequestHandler = async (req, res) => {
    const input = resetPasswordSchema.parse(req.body);
    await staff.resetPassword(input.token, input.password, metaOf(req));
    res.status(204).end();
  };

  const acceptInvitation: RequestHandler = async (req, res) => {
    const input = acceptInvitationSchema.parse(req.body);
    const session = await staff.acceptInvitation(input.token, input.password, metaOf(req));
    respondWithSession(res, REFRESH_COOKIES.staff, session);
  };

  const sendEmailVerification: RequestHandler = async (req, res) => {
    await staff.sendEmailVerification(getStaffAuth(req).userId);
    res.status(202).json({ status: 'accepted' });
  };

  const verifyEmail: RequestHandler = async (req, res) => {
    const input = verifyEmailSchema.parse(req.body);
    await staff.verifyEmail(input.token, metaOf(req));
    res.status(204).end();
  };

  // ---------- patient ----------
  const requestPatientOtp: RequestHandler = async (req, res) => {
    const input = patientOtpRequestSchema.parse(req.body);
    res.status(202).json(await patients.requestOtp(input));
  };

  const verifyPatientOtp: RequestHandler = async (req, res) => {
    const input = patientOtpVerifySchema.parse(req.body);
    const { session, patient } = await patients.verifyOtp(input, metaOf(req));
    respondWithSession(res, REFRESH_COOKIES.patient, session, { patient });
  };

  const refreshPatient: RequestHandler = async (req, res) => {
    const cookie = REFRESH_COOKIES.patient;
    try {
      const session = await sessions.rotate(readCookie(req, cookie), 'PATIENT', metaOf(req));
      respondWithSession(res, cookie, session);
    } catch (error) {
      cookies.clear(res, cookie);
      throw error;
    }
  };

  const logoutPatient: RequestHandler = async (req, res) => {
    await sessions.revoke(readCookie(req, REFRESH_COOKIES.patient));
    cookies.clear(res, REFRESH_COOKIES.patient);
    res.status(204).end();
  };

  const patientMe: RequestHandler = async (req, res) => {
    res.json(await patients.profile(getPatientAuth(req).patientId));
  };

  const updatePatientMe: RequestHandler = async (req, res) => {
    const input = updatePatientProfileSchema.parse(req.body);
    res.json(await patients.updateProfile(getPatientAuth(req).patientId, input));
  };

  return {
    updatePatientMe,
    login,
    signup,
    refresh,
    logout,
    me,
    forgotPassword,
    resetPassword,
    acceptInvitation,
    sendEmailVerification,
    verifyEmail,
    requestPatientOtp,
    verifyPatientOtp,
    refreshPatient,
    logoutPatient,
    patientMe,
  };
}
