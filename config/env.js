import { config } from "dotenv";
import { resolve } from "node:path";

const envName = process.env.NODE_ENV || "development";
const envFile = resolve(process.cwd(), `.env.${envName}.local`);

config({ path: envFile });

export const PORT = process.env.PORT || 10000;
export const NODE_ENV = process.env.NODE_ENV || envName;
export const DATABASE_URL = process.env.DATABASE_URL;
export const JWT_SECRET =
  process.env.JWT_SECRET ||
  (NODE_ENV === "production" ? undefined : "change_this_secret");
export const REDIS_URL = process.env.REDIS_URL;
export const UPSTASH_REDIS_REST_URL = process.env.UPSTASH_REDIS_REST_URL;
export const UPSTASH_REDIS_REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
export const RESEND_API_KEY = process.env.RESEND_API_KEY;
export const RESEND_FROM = process.env.RESEND_FROM || "onboarding@resend.dev";
export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "1d";
// Prefer the common uppercase env var `ARCJET_KEY`, but fall back to legacy `Arcjet_KEY`.
export const Arcjet_KEY = process.env.ARCJET_KEY || process.env.Arcjet_KEY;
export const Arcjet_ENV = process.env.ARCJET_ENV || process.env.Arcjet_ENV || "development";

export const QSTASH_URL = process.env.QSTASH_URL;
export const QSTASH_TOKEN = process.env.QSTASH_TOKEN;
export const QSTASH_CURRENT_SIGNING_KEY = process.env.QSTASH_CURRENT_SIGNING_KEY;
export const QSTASH_NEXT_SIGNING_KEY = process.env.QSTASH_NEXT_SIGNING_KEY;
export const WORKFLOW_SECRET = process.env.WORKFLOW_SECRET;
export const SERVER_URL = process.env.SERVER_URL || `http://localhost:${PORT}`;
export const EMAIL_USER = process.env.EMAIL_USER;
export const EMAIL_PASSWORD = process.env.EMAIL_PASSWORD;

if (NODE_ENV === "production") {
  const requiredVariables = [
    ["DATABASE_URL", DATABASE_URL],
    ["JWT_SECRET", JWT_SECRET],
    ["ARCJET_KEY", Arcjet_KEY],
    ["UPSTASH_REDIS_REST_URL", UPSTASH_REDIS_REST_URL],
    ["UPSTASH_REDIS_REST_TOKEN", UPSTASH_REDIS_REST_TOKEN],
    ["RESEND_API_KEY", RESEND_API_KEY],
  ];

  const missingVariables = requiredVariables
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missingVariables.length > 0) {
    throw new Error(
      `Missing required production environment variables: ${missingVariables.join(", ")}`,
    );
  }
}