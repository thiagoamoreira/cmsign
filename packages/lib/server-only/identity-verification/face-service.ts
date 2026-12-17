import { IDENTITY_FACE_SERVICE_URL } from '../../constants/identity-verification';
import type { TIdentityChallengeStep } from '../../utils/identity-verification';

export type TLivenessResult = {
  /**
   * The person performed the requested movements with the same face throughout.
   */
  live: boolean;
  /**
   * Similarity with the ID photo (0 to 1), or null when no ID photo was compared.
   */
  score: number | null;
  /**
   * Short, non-personal explanation for the audit log.
   */
  reason: string | null;
  /**
   * Index in `frames` of the best frame of each challenge step.
   */
  best: number[];
  /**
   * Detected movement numbers, logged to tune the thresholds.
   */
  stats: string | null;
};

export type TFaceCompareResult = {
  ok: boolean;
  score: number;
  reason: string | null;
};

const failedLiveness = (reason: string): TLivenessResult => ({
  live: false,
  score: null,
  reason,
  best: [],
  stats: null,
});

const toBlob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });

export const isFaceServiceEnabled = () => IDENTITY_FACE_SERVICE_URL() !== '';

/**
 * Runs the live selfie check on the face service, which keeps every image inside the server
 * (no third party), and compares it with the ID photo when one is given.
 */
export const checkLiveness = async ({
  document,
  frames,
  challenge,
}: {
  document: Uint8Array | null;
  frames: { image: Uint8Array; step: number }[];
  challenge: TIdentityChallengeStep[];
}): Promise<TLivenessResult> => {
  const form = new FormData();

  if (document) {
    form.set('document', toBlob(document), 'document.jpg');
  }

  frames.forEach((frame, index) => {
    form.append('frame', toBlob(frame.image), `f${index}.jpg`);
  });

  form.set('meta', JSON.stringify({ steps: frames.map((frame) => frame.step), challenge }));

  let response: Response;

  try {
    response = await fetch(`${IDENTITY_FACE_SERVICE_URL()}/liveness`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    return failedLiveness('face service unavailable');
  }

  if (!response.ok) {
    return failedLiveness(`face service refused (${response.status})`);
  }

  try {
    const body: Record<string, unknown> = await response.json();

    const best = Array.isArray(body.best) ? body.best.filter((index): index is number => Number.isInteger(index)) : [];

    return {
      live: body.live === true && best.length === challenge.length,
      score: typeof body.score === 'number' ? body.score : null,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 120) : null,
      best,
      stats: typeof body.stats === 'string' ? body.stats.slice(0, 300) : null,
    };
  } catch {
    return failedLiveness('invalid face service response');
  }
};

/**
 * Compares the ID photo with selfies taken as plain photos (no liveness).
 */
export const compareFaces = async ({
  document,
  selfies,
  minScore,
}: {
  document: Uint8Array;
  selfies: Uint8Array[];
  minScore: number;
}): Promise<TFaceCompareResult> => {
  const form = new FormData();

  form.set('document', toBlob(document), 'document.jpg');

  selfies.forEach((selfie, index) => {
    form.append('selfie', toBlob(selfie), `selfie${index}.jpg`);
  });

  form.set('min_score', String(minScore));

  let response: Response;

  try {
    response = await fetch(`${IDENTITY_FACE_SERVICE_URL()}/compare`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    return { ok: false, score: 0, reason: 'face service unavailable' };
  }

  if (!response.ok) {
    return { ok: false, score: 0, reason: `face service refused (${response.status})` };
  }

  try {
    const body: Record<string, unknown> = await response.json();
    const score = typeof body.score === 'number' ? body.score : 0;

    return {
      ok: body.ok === true && score >= minScore,
      score,
      reason: typeof body.reason === 'string' ? body.reason.slice(0, 120) : null,
    };
  } catch {
    return { ok: false, score: 0, reason: 'invalid face service response' };
  }
};
