import { createHmac, timingSafeEqual } from "node:crypto";

// "Remember this device": a signed cookie that says "this browser opened a personal Book link for
// this person on this production". It is only ever issued after a valid personal link is opened,
// never from a typed email. It lasts 120 days and is re-checked against the current roster on use.

export const DEVICE_COOKIE_PREFIX = "pb_dev_";
export const DEVICE_MAX_AGE_SECONDS = 120 * 24 * 60 * 60;

export const deviceCookieName = (projectId: string) => `${DEVICE_COOKIE_PREFIX}${projectId.replace(/-/g, "").slice(0, 16)}`;

// A key derived for this one purpose, so the shared secret is never used directly.
const sign = (payload: string, secret: string) => {
  const key = createHmac("sha256", secret).update("production-book-device-v1").digest();
  return createHmac("sha256", key).update(`production-book-device-v1.${payload}`).digest("base64url");
};

export function createDeviceValue(projectId: string, personId: string, secret: string, now = Date.now()) {
  const expires = Math.floor(now / 1000) + DEVICE_MAX_AGE_SECONDS;
  const payload = `${projectId}.${personId}.${expires}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function readDeviceValue(value: string | undefined, projectId: string, secret: string, now = Date.now()) {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const [project, person, expires, signature] = parts;
  if (project !== projectId || !/^[0-9a-f-]{36}$/i.test(person)) return null;
  if (!/^\d{1,12}$/.test(expires) || Number(expires) < Math.floor(now / 1000)) return null;
  const expected = Buffer.from(sign(`${project}.${person}.${expires}`, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { personId: person, issuedAt: (Number(expires) - DEVICE_MAX_AGE_SECONDS) * 1000 };
}
