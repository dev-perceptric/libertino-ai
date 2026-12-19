import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { Pool } from 'pg';
import { MAX_NAME_LENGTH, MIN_PASSWORD_LENGTH, isNoteStyle, isSpecialty } from '@libertino/contracts';
import type { Logger } from './logger.js';
import { resetPasswordEmail, verifyEmail, type Mailer } from './mail.js';

// Scribe accounts: email and password through Better Auth, stored in Postgres in the `scribe` schema.
// The chat keeps its own Clerk logins; the two never share a user.

export const SCRIBE_AUTH_PATH = '/api/auth';

// Better Auth takes durations in seconds.
const MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const HOUR = MINUTES_PER_HOUR * MINUTE;
const DAY = HOURS_PER_DAY * HOUR;
const SESSION_DAYS = 30;
const MAX_PASSWORD_LENGTH = 128;
const POOL_SIZE = 5;
// Sign-up, sign-in and the email routes: a few tries a minute from one address.
const STRICT_WINDOW = MINUTE;
const STRICT_MAX = 5;
const DEFAULT_WINDOW = MINUTE;
const DEFAULT_MAX = 60;

export type ScribeAuthOptions = {
  databaseUrl: string;
  secret: string;
  // Where this gateway is reached, e.g. https://api.libertino.chat.
  apiUrl: string;
  // The site whose pages call these routes, e.g. https://libertino.chat.
  siteUrl: string;
  mailer: Mailer;
  logger: Logger;
  // Turns on rate limits. Tests switch it off to sign many people up quickly.
  rateLimit?: boolean;
};

const checkProfile = (data: Record<string, unknown>) => {
  if (data.specialty !== undefined && data.specialty !== null && !isSpecialty(data.specialty)) {
    throw new APIError('BAD_REQUEST', { message: 'Pick a specialty from the list.' });
  }
  if (data.noteStyle !== undefined && data.noteStyle !== null && !isNoteStyle(data.noteStyle)) {
    throw new APIError('BAD_REQUEST', { message: 'Pick a note style from the list.' });
  }
  if (data.name !== undefined) {
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    if (!name || name.length > MAX_NAME_LENGTH) {
      throw new APIError('BAD_REQUEST', { message: `Enter a name up to ${MAX_NAME_LENGTH} characters.` });
    }
  }
};

export const createScribeAuth = (options: ScribeAuthOptions) => {
  const { logger, mailer } = options;
  // Every table lives in the `scribe` schema, apart from the chat's tables in `public`.
  const pool = new Pool({ connectionString: options.databaseUrl, max: POOL_SIZE, options: '-c search_path=scribe' });

  // Emails go out in the background so a slow send can't reveal whether an address has an account.
  // A failed send is logged as a code by the mailer.
  const sendInBackground = (email: Parameters<Mailer['send']>[0]) => {
    const send = async () => {
      try {
        await mailer.send(email);
      } catch {
        logger.error({ msg: 'account email failed', code: 'email_failed' });
      }
    };
    void send();
  };

  const auth = betterAuth({
    appName: 'Libertino',
    baseURL: options.apiUrl,
    basePath: SCRIBE_AUTH_PATH,
    secret: options.secret,
    database: pool,
    trustedOrigins: [options.siteUrl],
    telemetry: { enabled: false },
    // Better Auth's own messages can hold an email address, so only the level reaches the log.
    logger: {
      level: 'error',
      log: (level) => logger.error({ msg: 'auth message', code: `auth_${level}` }),
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      resetPasswordTokenExpiresIn: HOUR,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => sendInBackground(resetPasswordEmail(user.email, user.name, url)),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      expiresIn: DAY,
      sendVerificationEmail: async ({ user, url }) => sendInBackground(verifyEmail(user.email, user.name, url)),
    },
    user: {
      additionalFields: {
        specialty: { type: 'string', required: false, input: true },
        noteStyle: { type: 'string', required: false, input: true },
      },
    },
    session: {
      expiresIn: SESSION_DAYS * DAY,
      updateAge: DAY,
    },
    rateLimit: {
      enabled: options.rateLimit ?? true,
      storage: 'memory',
      window: DEFAULT_WINDOW,
      max: DEFAULT_MAX,
      customRules: {
        '/sign-up/email': { window: STRICT_WINDOW, max: STRICT_MAX },
        '/sign-in/email': { window: STRICT_WINDOW, max: STRICT_MAX },
        '/request-password-reset': { window: STRICT_WINDOW, max: STRICT_MAX },
        '/send-verification-email': { window: STRICT_WINDOW, max: STRICT_MAX },
      },
    },
    advanced: {
      database: { generateId: 'uuid' },
      // Always check that callers and return links belong to the site, even under tests (Better Auth skips it there).
      disableOriginCheck: false,
      // Traefik sets X-Real-IP to the caller's address and replaces any value the caller sent.
      ipAddress: { ipAddressHeaders: ['x-real-ip'] },
    },
    databaseHooks: {
      user: {
        create: { before: async (user) => checkProfile(user) },
        update: { before: async (user) => checkProfile(user) },
      },
      session: {
        // The address is used for rate limits only. Sessions never store it, or the browser's user agent.
        create: { before: async (session) => ({ data: { ...session, ipAddress: null, userAgent: null } }) },
      },
    },
  });

  return { auth, close: () => pool.end() };
};

export type ScribeAuth = ReturnType<typeof createScribeAuth>['auth'];
