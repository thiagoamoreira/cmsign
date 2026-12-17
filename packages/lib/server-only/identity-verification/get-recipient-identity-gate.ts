import { RecipientIdentityVerificationStatus } from '@prisma/client';

import { BRAND_COMPANY_NAME } from '../../constants/brand';
import { IDENTITY_MAX_ATTEMPTS, IDENTITY_PRIVACY_POLICY_URL } from '../../constants/identity-verification';
import { isFaceServiceEnabled } from './face-service';
import { getRecipientIdentityContext } from './get-recipient-identity-context';

/**
 * What the signing page shows instead of the document while the recipient still has to verify
 * their identity, or null when the page can load the document. Carries no document content.
 */
export const getRecipientIdentityGate = async ({ token }: { token: string }) => {
  const context = await getRecipientIdentityContext({ token });

  if (!context || !context.method || !context.isActionable) {
    return null;
  }

  const { verification, recipient, envelope, method } = context;

  if (verification?.status === RecipientIdentityVerificationStatus.VERIFIED) {
    return null;
  }

  return {
    token,
    method,
    documentTitle: envelope.title,
    recipientName: recipient.name,
    status: verification?.status ?? RecipientIdentityVerificationStatus.PENDING,
    attemptsLeft: Math.max(0, IDENTITY_MAX_ATTEMPTS - (verification?.attempts ?? 0)),
    liveness: isFaceServiceEnabled(),
    /**
     * Face match needs the face service; without it the recipient cannot complete the check.
     */
    isAvailable: method !== 'FACE_MATCH' || isFaceServiceEnabled(),
    controllerName: BRAND_COMPANY_NAME(),
    privacyPolicyUrl: IDENTITY_PRIVACY_POLICY_URL() || null,
  };
};

export type TRecipientIdentityGate = NonNullable<Awaited<ReturnType<typeof getRecipientIdentityGate>>>;
