import { prisma } from '@documenso/prisma';
import { DocumentStatus, SigningStatus } from '@prisma/client';

import { extractDocumentAuthMethods } from '../../utils/document-auth';
import { getIdentityVerificationMethod } from '../../utils/identity-verification';

/**
 * Loads what the identity check needs for the recipient that owns the token, or null when the token
 * does not exist. `method` is null when the recipient has no identity requirement.
 */
export const getRecipientIdentityContext = async ({ token }: { token: string }) => {
  if (!token || token.length > 200) {
    return null;
  }

  const recipient = await prisma.recipient.findFirst({
    where: {
      token,
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      signingStatus: true,
      authOptions: true,
      envelopeId: true,
      envelope: {
        select: {
          id: true,
          title: true,
          status: true,
          deletedAt: true,
          authOptions: true,
          teamId: true,
        },
      },
      identityVerification: true,
    },
  });

  if (!recipient) {
    return null;
  }

  const { derivedRecipientAccessAuth } = extractDocumentAuthMethods({
    documentAuth: recipient.envelope.authOptions,
    recipientAuth: recipient.authOptions,
  });

  const method = getIdentityVerificationMethod(derivedRecipientAccessAuth);

  const isActionable =
    recipient.envelope.status === DocumentStatus.PENDING &&
    !recipient.envelope.deletedAt &&
    recipient.signingStatus === SigningStatus.NOT_SIGNED;

  return {
    recipient,
    envelope: recipient.envelope,
    verification: recipient.identityVerification,
    method,
    isActionable,
  };
};

export type TRecipientIdentityContext = NonNullable<Awaited<ReturnType<typeof getRecipientIdentityContext>>>;
