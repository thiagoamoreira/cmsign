import { prisma } from '@documenso/prisma';
import { type Envelope, type Recipient, RecipientIdentityVerificationStatus } from '@prisma/client';

import { AppError, AppErrorCode } from '../../errors/app-error';
import { extractDocumentAuthMethods } from '../../utils/document-auth';
import { getIdentityVerificationMethod } from '../../utils/identity-verification';

type IsRecipientIdentityVerifiedOptions = {
  envelope: Pick<Envelope, 'authOptions'>;
  recipient: Pick<Recipient, 'id' | 'authOptions'>;
};

/**
 * True when the recipient has no identity requirement, or has passed it.
 */
export const isRecipientIdentityVerified = async ({ envelope, recipient }: IsRecipientIdentityVerifiedOptions) => {
  const { derivedRecipientAccessAuth } = extractDocumentAuthMethods({
    documentAuth: envelope.authOptions,
    recipientAuth: recipient.authOptions,
  });

  if (!getIdentityVerificationMethod(derivedRecipientAccessAuth)) {
    return true;
  }

  const verification = await prisma.recipientIdentityVerification.findUnique({
    where: {
      recipientId: recipient.id,
    },
    select: {
      status: true,
    },
  });

  return verification?.status === RecipientIdentityVerificationStatus.VERIFIED;
};

/**
 * Server-side guard for every signing action, so the requirement cannot be skipped by calling the
 * API directly instead of going through the signing page.
 */
export const assertRecipientIdentityVerified = async (options: IsRecipientIdentityVerifiedOptions) => {
  if (!(await isRecipientIdentityVerified(options))) {
    throw new AppError(AppErrorCode.UNAUTHORIZED, {
      message: 'Identity verification required',
    });
  }
};
