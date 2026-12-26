import { env } from '../utils/env';

export const IDENTITY_MAX_ATTEMPTS = 3;

/**
 * Head movements of a live selfie are issued by the server and accepted once, within this window.
 */
export const IDENTITY_CHALLENGE_TTL_MS = 10 * 60 * 1000;

export const IDENTITY_MIN_FRAMES = 6;
export const IDENTITY_MAX_FRAMES = 60;
export const IDENTITY_MAX_FRAME_BYTES = 1024 * 1024;
export const IDENTITY_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const IDENTITY_MAX_SELFIES = 3;

/**
 * Base URL of the face service (`apps/face-service`). Without it, selfies are captured as
 * photos with no liveness check, and face matching is unavailable.
 */
export const IDENTITY_FACE_SERVICE_URL = () =>
  (env('NEXT_PRIVATE_IDENTITY_FACE_SERVICE_URL') || '').replace(/\/+$/, '');

/**
 * Minimum similarity (0 to 1) between the selfie and the ID photo for IDENTITY_FACE_MATCH.
 */
export const IDENTITY_FACE_MATCH_MIN_SCORE = () => {
  const value = Number(env('NEXT_PRIVATE_IDENTITY_FACE_MATCH_MIN_SCORE'));

  return Number.isFinite(value) && value > 0 && value < 1 ? value : 0.35;
};

/**
 * Days to keep the photos after the envelope is completed. 0 keeps them indefinitely.
 * The SHA-256 of each photo stays in the audit log either way.
 */
export const IDENTITY_EVIDENCE_RETENTION_DAYS = () => {
  const value = Number(env('NEXT_PRIVATE_IDENTITY_EVIDENCE_RETENTION_DAYS'));

  return Number.isInteger(value) && value > 0 ? value : 0;
};

/**
 * Privacy policy linked from the consent term the recipient accepts (LGPD).
 */
export const IDENTITY_PRIVACY_POLICY_URL = () => env('NEXT_PUBLIC_IDENTITY_PRIVACY_POLICY_URL') || '';
