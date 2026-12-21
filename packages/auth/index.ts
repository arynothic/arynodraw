import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { db } from '@aryno/database';
import { sendMail } from './mail';

export { sendMail };
export const webOrigin = new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000').origin;
export const authOrigin = new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:4000').origin;
const secret = process.env.BETTER_AUTH_SECRET;
if (!secret || secret.length < 32) throw new Error('Set BETTER_AUTH_SECRET to at least 32 characters.');
const production = process.env.NODE_ENV === 'production';
if (production && (!authOrigin.startsWith('https:') || !webOrigin.startsWith('https:'))) {
  throw new Error('The public web and auth origins must use HTTPS in production.');
}
if (production && (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM)) {
  throw new Error('Set RESEND_API_KEY and MAIL_FROM for production account emails.');
}
const googleId = process.env.GOOGLE_CLIENT_ID;
const googleSecret = process.env.GOOGLE_CLIENT_SECRET;
export const googleEnabled = Boolean(googleId && googleSecret);
export const demoAccount = !production && process.env.DEV_DEMO_LOGIN === 'true' &&
  process.env.REQUIRE_EMAIL_VERIFICATION === 'false' && process.env.DEV_LOG_MAIL === 'true' &&
  !process.env.RESEND_API_KEY && [webOrigin, authOrigin].every((origin) =>
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname))
  ? { email: 'demo@arynodraw.test', password: 'ArynoDrawDemo!2026' }
  : null;

export const auth = betterAuth({
  appName: 'ArynoDraw',
  baseURL: authOrigin,
  basePath: '/api/auth',
  secret,
  database: prismaAdapter(db, { provider: 'postgresql' }),
  trustedOrigins: [webOrigin, authOrigin],
  advanced: { useSecureCookies: authOrigin.startsWith('https:') },
  rateLimit: { enabled: true, window: 60, max: 60 },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: production || process.env.REQUIRE_EMAIL_VERIFICATION !== 'false',
    minPasswordLength: 10,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    password: {
      hash: (password) => Bun.password.hash(password, { algorithm: 'argon2id' }),
      verify: ({ hash, password }) => Bun.password.verify(password, hash),
    },
    sendResetPassword: async ({ user, url }) => {
      await sendMail(user.email, 'Reset your ArynoDraw password', `Reset your password: ${url}`);
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendMail(user.email, 'Verify your ArynoDraw email', `Verify your account: ${url}`);
    },
  },
  socialProviders: googleId && googleSecret ? { google: { clientId: googleId, clientSecret: googleSecret } } : {},
  session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24, cookieCache: { enabled: false } },
});
