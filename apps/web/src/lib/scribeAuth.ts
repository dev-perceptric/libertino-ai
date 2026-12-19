'use client';
import { createAuthClient } from 'better-auth/react';
import { inferAdditionalFields } from 'better-auth/client/plugins';
import type { NoteStyle, ScribePlan, Specialty } from '@libertino/contracts';
import { SCRIBE_PLANS } from '@libertino/contracts';

// Scribe accounts live in the gateway (Better Auth at /api/auth). Its session cookie belongs to the gateway's
// address, so every call sends credentials.
export const scribeAuth = createAuthClient({
  baseURL: `${process.env.NEXT_PUBLIC_GATEWAY_URL}/api/auth`,
  fetchOptions: { credentials: 'include' },
  plugins: [
    inferAdditionalFields({
      user: {
        specialty: { type: 'string', required: false },
        noteStyle: { type: 'string', required: false },
      },
    }),
  ],
});

export type ScribeUser = {
  id: string;
  name: string;
  email: string;
  specialty?: Specialty | string | null;
  noteStyle?: NoteStyle | string | null;
};

export const SCRIBE_HOME = '/scribe';
export const SCRIBE_WELCOME = '/scribe/welcome';
export const SCRIBE_LOGIN = '/scribe/login';

// Return links in account emails must point at this site, which the gateway checks.
export const siteUrl = (path: string) => `${window.location.origin}${path}`;

// Onboarding is done once a specialty and note style are saved.
export const isOnboarded = (user: Pick<ScribeUser, 'specialty' | 'noteStyle'>) => Boolean(user.specialty && user.noteStyle);

// The address a person just signed up with, kept for the "check your email" page. Never put in a URL.
const PENDING_EMAIL_KEY = 'scribe.pendingEmail';
// The paid plan picked on the homepage, remembered until the plans page opens after onboarding.
const PICKED_PLAN_KEY = 'scribe.pickedPlan';

export const rememberPendingEmail = (email: string) => sessionStorage.setItem(PENDING_EMAIL_KEY, email);
export const pendingEmail = () => sessionStorage.getItem(PENDING_EMAIL_KEY) ?? '';

const isPlan = (value: unknown): value is ScribePlan => typeof value === 'string' && (SCRIBE_PLANS as readonly string[]).includes(value);

export const rememberPickedPlan = (value: string | null) => {
  if (isPlan(value)) localStorage.setItem(PICKED_PLAN_KEY, value);
};
export const pickedPlan = (): ScribePlan => {
  const value = localStorage.getItem(PICKED_PLAN_KEY);
  return isPlan(value) ? value : 'free';
};
export const clearPickedPlan = () => localStorage.removeItem(PICKED_PLAN_KEY);

// Better Auth error codes, in words a person can act on.
const MESSAGES: Record<string, string> = {
  USER_ALREADY_EXISTS: 'An account with this email already exists. Log in instead.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'An account with this email already exists. Log in instead.',
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match.",
  INVALID_EMAIL: 'Enter a valid email address.',
  PASSWORD_TOO_SHORT: 'Use at least 10 characters for your password.',
  PASSWORD_TOO_LONG: 'Use 128 characters or fewer for your password.',
  EMAIL_NOT_VERIFIED: 'Confirm your email first. We just sent you a new link.',
  INVALID_TOKEN: 'This link has expired or was already used. Ask for a new one.',
};
const TOO_MANY_TRIES = 429;

export const errorMessage = (error: { code?: string; message?: string; status?: number } | null | undefined) => {
  if (!error) return '';
  if (error.status === TOO_MANY_TRIES) return 'Too many tries. Wait a minute, then try again.';
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code];
  return error.message || 'Something went wrong. Try again.';
};
