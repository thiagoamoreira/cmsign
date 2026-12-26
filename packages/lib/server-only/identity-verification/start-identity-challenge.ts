import { randomInt } from 'node:crypto';

import { prisma } from '@documenso/prisma';
import { RecipientIdentityVerificationStatus } from '@prisma/client';

import { AppError, AppErrorCode } from '../../errors/app-error';
import { createIdentityChallenge } from '../../utils/identity-verification';
import { isFaceServiceEnabled } from './face-service';
import { getRecipientIdentityContext } from './get-recipient-identity-context';

export const IDENTITY_VERIFICATION_BLOCKED = 'IDENTITY_VERIFICATION_BLOCKED';

/**
 * Issues the head movements of a live selfie. A new challenge replaces the previous one, and each is
 * accepted once, so a recorded video of an earlier attempt cannot be replayed.
 */
export const startIdentityChallenge = async ({ token }: { token: string }) => {
  const context = await getRecipientIdentityContext({ token });

  if (!context || !context.method || !context.isActionable) {
    throw new AppError(AppErrorCode.NOT_FOUND, {
      message: 'Identity verification not found',
    });
  }

  if (!isFaceServiceEnabled()) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'Live selfie is not available on this server',
    });
  }

  if (context.verification?.status === RecipientIdentityVerificationStatus.VERIFIED) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'Identity already verified',
    });
  }

  if (context.verification?.status === RecipientIdentityVerificationStatus.BLOCKED) {
    throw new AppError(IDENTITY_VERIFICATION_BLOCKED, {
      message: 'Too many attempts',
      statusCode: 423,
    });
  }

  const steps = createIdentityChallenge((max) => randomInt(max));

  await prisma.recipientIdentityVerification.upsert({
    where: {
      recipientId: context.recipient.id,
    },
    create: {
      recipientId: context.recipient.id,
      envelopeId: context.envelope.id,
      challenge: steps,
      challengeIssuedAt: new Date(),
    },
    update: {
      challenge: steps,
      challengeIssuedAt: new Date(),
    },
  });

  return { steps };
};
