import { getOptionalNonEmbedSession } from '@documenso/auth/server/lib/session/embed-session-restrictions';
import { AppError, AppErrorCode } from '@documenso/lib/errors/app-error';
import { checkIdentityDocument } from '@documenso/lib/server-only/identity-verification/check-identity-document';
import { getIdentityEvidenceFile } from '@documenso/lib/server-only/identity-verification/manage-envelope-identity-verifications';
import {
  IDENTITY_VERIFICATION_BLOCKED,
  startIdentityChallenge,
} from '@documenso/lib/server-only/identity-verification/start-identity-challenge';
import { submitIdentityEvidence } from '@documenso/lib/server-only/identity-verification/submit-identity-evidence';
import { assertRateLimit } from '@documenso/lib/server-only/rate-limit/rate-limit-middleware';
import {
  identityChallengeRateLimit,
  identityDocumentRateLimit,
  identityEvidenceRateLimit,
} from '@documenso/lib/server-only/rate-limit/rate-limits';
import { sValidator } from '@hono/standard-validator';
import { type Context, Hono } from 'hono';
import { z } from 'zod';

import type { HonoEnv } from '../../router';

const ZTokenParamsSchema = z.object({
  token: z.string().min(1).max(200),
});

const ZEvidenceFileParamsSchema = z.object({
  envelopeId: z.string().min(1),
  evidenceId: z.string().min(1),
});

const ZEvidenceFileQuerySchema = z.object({
  teamId: z.coerce.number().int().positive(),
});

const readFile = async (value: unknown) => {
  if (value instanceof File && value.size > 0) {
    return new Uint8Array(await value.arrayBuffer());
  }

  return null;
};

const toErrorResponse = (c: Context<HonoEnv>, error: unknown) => {
  const appError = AppError.parseError(error);

  const status = (() => {
    if (appError.code === IDENTITY_VERIFICATION_BLOCKED) {
      return 423;
    }

    switch (appError.code) {
      case AppErrorCode.NOT_FOUND:
        return 404;
      case AppErrorCode.UNAUTHORIZED:
        return 401;
      case AppErrorCode.TOO_MANY_REQUESTS:
        return 429;
      case AppErrorCode.EXPIRED_CODE:
        return 409;
      case AppErrorCode.INVALID_BODY:
      case AppErrorCode.INVALID_REQUEST:
        return 400;
      default:
        return 500;
    }
  })();

  if (status === 500) {
    c.get('logger').error({ event: 'identity.error', message: appError.message });
  }

  return c.json({ code: appError.code, message: status === 500 ? 'Internal error' : appError.message }, status);
};

/**
 * CM Sign identity verification. The recipient routes authenticate with the signing token, like
 * the rest of the signing page; the photo route requires a team member session.
 */
export const identityRoute = new Hono<HonoEnv>()
  .post('/token/:token/challenge', sValidator('param', ZTokenParamsSchema), async (c) => {
    const { token } = c.req.valid('param');
    const { requestMetadata } = c.get('context');

    try {
      assertRateLimit(
        await identityChallengeRateLimit.check({
          ip: requestMetadata.ipAddress ?? 'unknown',
          identifier: token,
        }),
      );

      return c.json(await startIdentityChallenge({ token }));
    } catch (error) {
      return toErrorResponse(c, error);
    }
  })
  .post('/token/:token/document', sValidator('param', ZTokenParamsSchema), async (c) => {
    const { token } = c.req.valid('param');
    const { requestMetadata } = c.get('context');

    try {
      assertRateLimit(
        await identityDocumentRateLimit.check({
          ip: requestMetadata.ipAddress ?? 'unknown',
          identifier: token,
        }),
      );

      const body = await c.req.parseBody();

      return c.json(
        await checkIdentityDocument({
          token,
          documentFront: await readFile(body.front),
          documentBack: await readFile(body.back),
        }),
      );
    } catch (error) {
      return toErrorResponse(c, error);
    }
  })
  .post('/token/:token/evidence', sValidator('param', ZTokenParamsSchema), async (c) => {
    const { token } = c.req.valid('param');
    const { requestMetadata } = c.get('context');

    try {
      assertRateLimit(
        await identityEvidenceRateLimit.check({
          ip: requestMetadata.ipAddress ?? 'unknown',
          identifier: token,
        }),
      );

      const body = await c.req.parseBody({ all: true });

      const selfies = (
        await Promise.all(['selfie1', 'selfie2', 'selfie3'].map(async (key) => await readFile(body[key])))
      ).filter((selfie): selfie is Uint8Array => selfie !== null);

      let steps: unknown = [];

      try {
        steps = JSON.parse(typeof body.steps === 'string' ? body.steps : '[]');
      } catch {
        steps = null;
      }

      const frameKeys = Object.keys(body)
        .filter((key) => /^frame\d+$/.test(key))
        .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));

      if (!Array.isArray(steps) || steps.length !== frameKeys.length) {
        throw new AppError(AppErrorCode.INVALID_BODY, {
          message: 'Each selfie frame needs its challenge step',
        });
      }

      const frames: { image: Uint8Array; step: number }[] = [];

      for (const [index, key] of frameKeys.entries()) {
        const image = await readFile(body[key]);

        if (image) {
          frames.push({ image, step: Number(steps[index]) });
        }
      }

      const result = await submitIdentityEvidence({
        token,
        consent: body.consent === '1',
        documentFront: await readFile(body.front),
        documentBack: await readFile(body.back),
        selfies,
        frames,
        requestMetadata,
      });

      return c.json(result);
    } catch (error) {
      return toErrorResponse(c, error);
    }
  })
  .get(
    '/envelope/:envelopeId/evidence/:evidenceId',
    sValidator('param', ZEvidenceFileParamsSchema),
    sValidator('query', ZEvidenceFileQuerySchema),
    async (c) => {
      const { envelopeId, evidenceId } = c.req.valid('param');
      const { teamId } = c.req.valid('query');

      const session = await getOptionalNonEmbedSession(c);

      if (!session.user) {
        return c.json({ message: 'Unauthorized' }, 401);
      }

      try {
        const { bytes, mimeType } = await getIdentityEvidenceFile({
          envelopeId,
          evidenceId,
          teamId,
          userId: session.user.id,
        });

        return c.body(bytes, 200, {
          'Content-Type': mimeType,
          'Cache-Control': 'private, no-store',
          'Content-Security-Policy': "default-src 'none'",
          'X-Content-Type-Options': 'nosniff',
        });
      } catch (error) {
        return toErrorResponse(c, error);
      }
    },
  );
