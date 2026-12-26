import { RecipientIdentityVerificationStatus } from '@prisma/client';

import { IDENTITY_MAX_IMAGE_BYTES } from '../../constants/identity-verification';
import { AppError, AppErrorCode } from '../../errors/app-error';
import { checkDocument, isFaceServiceEnabled, type TDocumentCheckResult } from './face-service';
import { getRecipientIdentityContext } from './get-recipient-identity-context';
import { IDENTITY_VERIFICATION_BLOCKED } from './start-identity-challenge';
import { assertIdentityImage } from './submit-identity-evidence';

export type CheckIdentityDocumentOptions = {
  token: string;
  documentFront: Uint8Array | null;
  documentBack: Uint8Array | null;
};

/**
 * Early check of the document photos, so the recipient can retake them right away. It does not count
 * as an attempt and stores nothing; the evidence submission checks the photos again.
 */
export const checkIdentityDocument = async ({ token, documentFront, documentBack }: CheckIdentityDocumentOptions) => {
  const context = await getRecipientIdentityContext({ token });

  if (!context || !context.method || !context.isActionable) {
    throw new AppError(AppErrorCode.NOT_FOUND, {
      message: 'Identity verification not found',
    });
  }

  if (context.verification?.status === RecipientIdentityVerificationStatus.BLOCKED) {
    throw new AppError(IDENTITY_VERIFICATION_BLOCKED, {
      message: 'Too many attempts',
      statusCode: 423,
    });
  }

  if (context.verification?.status === RecipientIdentityVerificationStatus.VERIFIED) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'Identity already verified',
    });
  }

  if (!documentFront) {
    throw new AppError(AppErrorCode.INVALID_BODY, {
      message: 'The front of the ID document is required',
    });
  }

  assertIdentityImage(documentFront, 'Document front', IDENTITY_MAX_IMAGE_BYTES);

  if (documentBack) {
    assertIdentityImage(documentBack, 'Document back', IDENTITY_MAX_IMAGE_BYTES);
  }

  // Without the face service the photos are only reviewed by the sender.
  if (!isFaceServiceEnabled()) {
    return {
      isChecked: false,
      isDocument: true,
    };
  }

  const result = await checkDocument({
    front: documentFront,
    back: documentBack,
    name: context.recipient.name,
  });

  return {
    isChecked: true,
    isDocument: result.isDocument,
    problem: getDocumentProblem(result),
    isServiceUnavailable: result.reason?.includes('face service') ?? false,
  };
};

/**
 * A name that cannot be checked (empty, or only short words) is not held against the recipient.
 */
export const getDocumentProblem = (result: TDocumentCheckResult) => {
  if (!result.isDocument) {
    return 'NOT_A_DOCUMENT' as const;
  }

  if (result.nameMatch === false) {
    return 'NAME_NOT_FOUND' as const;
  }

  return null;
};
