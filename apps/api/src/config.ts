// Configuration from the environment, with local-dev connection defaults.
// In production every value must come from the environment / secret store.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Load apps/api/.env when it exists (copy .env.example to start). Variables
// already set in the environment always win over the file. Tests never read
// it, so they always use the separate daveup_test database.
const ENV_FILE = fileURLToPath(new URL("../.env", import.meta.url));
if (process.env.NODE_ENV !== "test" && existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const env = process.env;
const isProd = env.NODE_ENV === "production";
const isTest = env.NODE_ENV === "test";

function required(name: string, devDefault: string): string {
  const v = env[name];
  if (v) return v;
  if (isProd) throw new Error(`Missing required env var ${name}`);
  return devDefault;
}

const dbName = isTest ? "daveup_test" : "daveup";

export const config = {
  isProd,
  isTest,
  port: Number(env.PORT ?? 4000),
  /** Owner connection: migrations, auth and church lookup. Bypasses RLS. */
  ownerDatabaseUrl: required("OWNER_DATABASE_URL", `postgres://daveup_owner:daveup_owner_dev@localhost:5434/${dbName}`),
  /** App connection: all church-scoped requests. Subject to RLS. */
  appDatabaseUrl: required("APP_DATABASE_URL", `postgres://daveup_app:daveup_app_dev@localhost:5434/${dbName}`),
  /** Secret used to hash OTP codes and session tokens. */
  authSecret: required("AUTH_SECRET", "local-dev-secret-not-for-production"),
  sessionDays: Number(env.SESSION_DAYS ?? 30),
  cookieSecure: isProd,
  otp: {
    /**
     * How sign-in codes are delivered:
     * - "termii": real SMS/WhatsApp (default when TERMII_API_KEY is set).
     * - "console": the code is written to the API server log only, never to HTTP.
     *   Local development only; refused in production.
     * - "none": no codes. People sign in with their phone number alone
     *   (default while no message service is set up). Anyone who knows a
     *   number can sign in as that person, so production refuses this unless
     *   ALLOW_PHONE_ONLY_SIGNIN=true is set on purpose.
     */
    provider: (env.OTP_PROVIDER ?? (env.TERMII_API_KEY ? "termii" : isTest ? "console" : "none")) as "termii" | "console" | "none",
    termiiApiKey: env.TERMII_API_KEY ?? "",
    termiiSenderId: env.TERMII_SENDER_ID ?? "DaveUp",
    termiiBaseUrl: (env.TERMII_BASE_URL || "https://api.ng.termii.com").replace(/\/+$/, ""),
    /** Termii channel: "dnd" (transactional SMS), "whatsapp" or "generic". */
    termiiChannel: env.TERMII_CHANNEL ?? "dnd",
  },
  email: {
    /**
     * "brevo": Brevo's API (default when BREVO_API_KEY is set).
     * "smtp": any SMTP server through Nodemailer (default when SMTP_HOST is set).
     *   With no SMTP_HOST in development it uses a free Ethereal test mailbox and
     *   logs a link to view each email.
     * "console": prints emails, including sign-in codes, to the API log.
     * Ethereal and console are for development only; refused in production.
     */
    provider: (env.EMAIL_PROVIDER || (env.BREVO_API_KEY ? "brevo" : env.SMTP_HOST ? "smtp" : "console")) as "brevo" | "smtp" | "console",
    smtp: {
      host: env.SMTP_HOST || "",
      port: Number(env.SMTP_PORT || 587),
      /** true for port 465 (TLS from the start); false uses STARTTLS on 587. */
      secure: (env.SMTP_SECURE || (env.SMTP_PORT === "465" ? "true" : "false")) === "true",
      user: env.SMTP_USER || "",
      pass: env.SMTP_PASS || "",
    },
    brevoApiKey: env.BREVO_API_KEY || "",
    brevoBaseUrl: (env.BREVO_BASE_URL || "https://api.brevo.com").replace(/\/+$/, ""),
    /** Must be a sender address verified in your Brevo account. */
    from: env.EMAIL_FROM || "no-reply@daveup.local",
    fromName: env.EMAIL_FROM_NAME || "DaveUp",
  },
  /** Public address of the web app, for links in emails. */
  appUrl: (env.APP_URL || "http://localhost:3000").replace(/\/$/, ""),
  /** Time zone used for dates and times written in emails. */
  timeZone: env.APP_TIMEZONE || "Africa/Lagos",
  /** The background sender runs inside the API process unless turned off (e.g. when a separate worker runs it). */
  notificationWorker: env.NOTIFICATION_WORKER !== "off",
  /**
   * DaveUp staff (super administrators): comma-separated emails. A person whose
   * VERIFIED email is listed can open the staff console. Staff can then give
   * others access in the console.
   */
  superAdminEmails: (env.SUPER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  /** DaveUp staff must turn on two-factor sign-in before the staff console opens. */
  staffTwoFactor: env.STAFF_TWO_FACTOR === "required",
  /**
   * Push notifications to phones and browsers (Web Push). Off until both VAPID
   * keys are set. Make a pair once with `npx web-push generate-vapid-keys` and
   * keep it: changing it stops every existing subscription. VAPID_SUBJECT is a
   * contact the push services can use: an https:// address or mailto:.
   */
  push: {
    publicKey: env.VAPID_PUBLIC_KEY || "",
    privateKey: env.VAPID_PRIVATE_KEY || "",
    subject: env.VAPID_SUBJECT || (env.APP_URL?.startsWith("https://") ? env.APP_URL.replace(/\/+$/, "") : "mailto:support@daveup.app"),
  },
  /** Audio and video calls through LiveKit (cloud.livekit.io or self-hosted). Calls are off until all three are set. */
  livekit: {
    url: env.LIVEKIT_URL || "",
    apiKey: env.LIVEKIT_API_KEY || "",
    apiSecret: env.LIVEKIT_API_SECRET || "",
  },
  /**
   * Church plans paid through Paystack. Online payment is off until
   * PAYSTACK_SECRET_KEY is set (sk_test_... while testing, sk_live_... for real
   * money). Webhooks are checked with the same key.
   */
  paystack: {
    secretKey: env.PAYSTACK_SECRET_KEY || "",
    baseUrl: (env.PAYSTACK_BASE_URL || "https://api.paystack.co").replace(/\/+$/, ""),
    /** DaveUp's share, in percent, of what members pay an organization to join. 0 unless set. */
    memberFeePercent: Number(env.MEMBER_FEE_PERCENT || 0),
  },
  /**
   * Sign in with Google (OAuth client of type "Web application" in Google
   * Cloud Console). Off until both are set. The authorised redirect URI is
   * APP_URL + /api/auth/google/callback.
   */
  google: {
    clientId: env.GOOGLE_CLIENT_ID || "",
    clientSecret: env.GOOGLE_CLIENT_SECRET || "",
  },
  /**
   * Shared files. "s3": any S3-compatible bucket (Cloudflare R2, AWS S3,
   * Backblaze B2), used when S3_BUCKET is set. "local": a folder on this
   * machine, for development only (refused in production).
   */
  storage: {
    provider: (env.STORAGE_PROVIDER || (env.S3_BUCKET ? "s3" : isProd ? "none" : "local")) as "s3" | "local" | "none",
    localDir: env.LOCAL_STORAGE_DIR || fileURLToPath(new URL("../.uploads", import.meta.url)),
    s3: {
      /** e.g. https://<account id>.r2.cloudflarestorage.com or https://s3.eu-west-1.amazonaws.com */
      endpoint: (env.S3_ENDPOINT || "").replace(/\/+$/, ""),
      region: env.S3_REGION || "auto",
      bucket: env.S3_BUCKET || "",
      accessKeyId: env.S3_ACCESS_KEY_ID || "",
      secretAccessKey: env.S3_SECRET_ACCESS_KEY || "",
    },
  },
} as const;

if (isProd) {
  const ok = (config.email.provider === "brevo" && config.email.brevoApiKey) || (config.email.provider === "smtp" && config.email.smtp.host);
  if (!ok || !env.EMAIL_FROM) {
    throw new Error("Email sign-in needs a real email service in production: set BREVO_API_KEY (or SMTP_HOST, SMTP_USER, SMTP_PASS) and EMAIL_FROM");
  }
}
if (isProd && !env.APP_URL) throw new Error("Set APP_URL to the public web address so email links work");

if (isProd && config.storage.provider === "local") {
  throw new Error("STORAGE_PROVIDER=local is for development only; set S3_BUCKET, S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY");
}
if (config.storage.provider === "s3") {
  const s3 = config.storage.s3;
  if (!s3.bucket || !s3.endpoint || !s3.accessKeyId || !s3.secretAccessKey) {
    throw new Error("File storage needs S3_BUCKET, S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY");
  }
}

if (!config.push.publicKey !== !config.push.privateKey) {
  throw new Error("Push notifications need both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY");
}
if (config.push.publicKey && !/^(https:\/\/|mailto:)/.test(config.push.subject)) {
  throw new Error("VAPID_SUBJECT must start with https:// or mailto:");
}
if (!config.google.clientId !== !config.google.clientSecret) {
  throw new Error("Google sign-in needs both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
}
if (config.paystack.secretKey && !/^sk_(test|live)_/.test(config.paystack.secretKey)) {
  throw new Error("PAYSTACK_SECRET_KEY should start with sk_test_ or sk_live_ (the secret key, not the public key)");
}

if (!(config.paystack.memberFeePercent >= 0 && config.paystack.memberFeePercent <= 20)) {
  throw new Error("MEMBER_FEE_PERCENT should be a number from 0 to 20");
}

if (isProd && config.otp.provider === "console") {
  throw new Error("OTP_PROVIDER=console is for local development only");
}
if (isProd && config.otp.provider === "none" && env.ALLOW_PHONE_ONLY_SIGNIN !== "true") {
  throw new Error("Sign-in without a code is off in production. Set TERMII_API_KEY, or ALLOW_PHONE_ONLY_SIGNIN=true to accept the risk.");
}
