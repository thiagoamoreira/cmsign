import { prisma } from '@documenso/prisma';
import { EnvelopeType, RecipientIdentityVerificationStatus } from '@prisma/client';

import { IDENTITY_MAX_ATTEMPTS } from '../../constants/identity-verification';
import { AppError, AppErrorCode } from '../../errors/app-error';
import { DOCUMENT_AUDIT_LOG_TYPE } from '../../types/document-audit-logs';
import type { ApiRequestMetadata } from '../../universal/extract-request-metadata';
import { getFileServerSide } from '../../universal/upload/get-file.server';
import { createDocumentAuditLogData } from '../../utils/document-audit-logs';
import { extractDocumentAuthMethods } from '../../utils/document-auth';
import { getIdentityVerificationMethod } from '../../utils/identity-verification';
import { getEnvelopeWhereInput } from '../envelope/get-envelope-by-id';

type EnvelopeAccessOptions = {
  envelopeId: string;
  userId: number;
  teamId: number;
};

const getAccessibleEnvelope = async ({ envelopeId, userId, teamId }: EnvelopeAccessOptions) => {
  const { envelopeWhereInput } = await getEnvelopeWhereInput({
    id: {
      type: 'envelopeId',
      id: envelopeId,
    },
    userId,
    teamId,
    type: EnvelopeType.DOCUMENT,
  });

  const envelope = await prisma.envelope.findFirst({
    where: envelopeWhereInput,
    select: {
      id: true,
      authOptions: true,
      recipients: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          authOptions: true,
          signingStatus: true,
          identityVerification: {
            include: {
              evidence: {
                select: {
                  id: true,
                  attempt: true,
                  kind: true,
                  sha256: true,
                  storageType: true,
                  createdAt: true,
                },
                orderBy: [
                  {
                    attempt: 'asc',
                  },
                  {
                    kind: 'asc',
                  },
                ],
              },
            },
          },
        },
        orderBy: {
          id: 'asc',
        },
      },
    },
  });

  if (!envelope) {
    throw new AppError(AppErrorCode.NOT_FOUND, {
      message: 'Envelope not found',
    });
  }

  return envelope;
};

const EVIDENCE_KIND_ORDER = ['document_front', 'document_back'];

/**
 * Per attempt: ID front, ID back, then the selfies in capture order.
 */
const sortEvidence = <T extends { attempt: number; kind: string }>(evidence: T[]) => {
  const rank = (kind: string) => {
    const index = EVIDENCE_KIND_ORDER.indexOf(kind);

    return index === -1 ? EVIDENCE_KIND_ORDER.length + Number(kind.replace(/\D/g, '') || 0) : index;
  };

  return [...evidence].sort((a, b) => a.attempt - b.attempt || rank(a.kind) - rank(b.kind));
};

/**
 * Identity verification status of each recipient that has the requirement, for the sender's view.
 */
export const getEnvelopeIdentityVerifications = async (options: EnvelopeAccessOptions) => {
  const envelope = await getAccessibleEnvelope(options);

  return envelope.recipients.flatMap((recipient) => {
    const { derivedRecipientAccessAuth } = extractDocumentAuthMethods({
      documentAuth: envelope.authOptions,
      recipientAuth: recipient.authOptions,
    });

    const method = getIdentityVerificationMethod(derivedRecipientAccessAuth);

    if (!method) {
      return [];
    }

    const verification = recipient.identityVerification;

    return [
      {
        recipientId: recipient.id,
        name: recipient.name,
        email: recipient.email,
        role: recipient.role,
        signingStatus: recipient.signingStatus,
        method,
        status: verification?.status ?? RecipientIdentityVerificationStatus.PENDING,
        attempts: verification?.attempts ?? 0,
        maxAttempts: IDENTITY_MAX_ATTEMPTS,
        faceMatchScore: verification?.faceMatchScore ?? null,
        documentNameMatch: readDocumentNameMatch(verification?.documentCheck),
        verifiedAt: verification?.verifiedAt ?? null,
        approvedManually: verification?.approvedByUserId !== null && verification?.approvedByUserId !== undefined,
        evidence: sortEvidence(verification?.evidence ?? []).map((item) => ({
          id: item.id,
          attempt: item.attempt,
          kind: item.kind,
          sha256: item.sha256,
          isAvailable: item.storageType !== null,
          createdAt: item.createdAt,
        })),
      },
    ];
  });
};

type RecipientActionOptions = EnvelopeAccessOptions & {
  recipientId: number;
  user: { id: number; name: string | null; email: string };
  requestMetadata: ApiRequestMetadata;
};

const getRecipientVerification = async ({
  recipientId,
  ...options
}: EnvelopeAccessOptions & { recipientId: number }) => {
  const envelope = await getAccessibleEnvelope(options);
  const recipient = envelope.recipients.find((item) => item.id === recipientId);

  if (!recipient) {
    throw new AppError(AppErrorCode.NOT_FOUND, {
      message: 'Recipient not found',
    });
  }

  const { derivedRecipientAccessAuth } = extractDocumentAuthMethods({
    documentAuth: envelope.authOptions,
    recipientAuth: recipient.authOptions,
  });

  const method = getIdentityVerificationMethod(derivedRecipientAccessAuth);

  if (!method) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'Recipient has no identity verification requirement',
    });
  }

  return { envelope, recipient, method };
};

/**
 * A team member lets the recipient through after reviewing the photos, for example when the face
 * service could not read an old ID photo.
 */
export const approveRecipientIdentity = async ({ user, requestMetadata, ...options }: RecipientActionOptions) => {
  const { envelope, recipient, method } = await getRecipientVerification(options);

  if (recipient.identityVerification?.status === RecipientIdentityVerificationStatus.VERIFIED) {
    return;
  }

  if (!recipient.identityVerification || recipient.identityVerification.evidence.length === 0) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'There are no photos to review yet',
    });
  }

  await prisma.$transaction([
    prisma.recipientIdentityVerification.update({
      where: {
        id: recipient.identityVerification.id,
      },
      data: {
        status: RecipientIdentityVerificationStatus.VERIFIED,
        verifiedAt: new Date(),
        approvedByUserId: user.id,
      },
    }),
    prisma.documentAuditLog.create({
      data: createDocumentAuditLogData({
        type: DOCUMENT_AUDIT_LOG_TYPE.DOCUMENT_ACCESS_AUTH_IDENTITY_APPROVED,
        envelopeId: envelope.id,
        user,
        metadata: requestMetadata,
        data: {
          recipientId: recipient.id,
          recipientName: recipient.name,
          recipientEmail: recipient.email,
          method,
        },
      }),
    }),
  ]);
};

/**
 * Gives a blocked recipient a new set of attempts. Earlier photos are kept for the record.
 */
export const resetRecipientIdentityAttempts = async ({ user, requestMetadata, ...options }: RecipientActionOptions) => {
  const { envelope, recipient, method } = await getRecipientVerification(options);
  const verification = recipient.identityVerification;

  if (!verification || verification.status === RecipientIdentityVerificationStatus.VERIFIED) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'Nothing to reset',
    });
  }

  await prisma.$transaction([
    prisma.recipientIdentityVerification.update({
      where: {
        id: verification.id,
      },
      data: {
        status: RecipientIdentityVerificationStatus.PENDING,
        attempts: 0,
      },
    }),
    prisma.documentAuditLog.create({
      data: createDocumentAuditLogData({
        type: DOCUMENT_AUDIT_LOG_TYPE.DOCUMENT_ACCESS_AUTH_IDENTITY_RESET,
        envelopeId: envelope.id,
        user,
        metadata: requestMetadata,
        data: {
          recipientId: recipient.id,
          recipientName: recipient.name,
          recipientEmail: recipient.email,
          method,
        },
      }),
    }),
  ]);
};

/**
 * Bytes of one stored photo, for team members with access to the envelope.
 */
export const getIdentityEvidenceFile = async ({
  evidenceId,
  ...options
}: EnvelopeAccessOptions & { evidenceId: string }) => {
  await getAccessibleEnvelope(options);

  const evidence = await prisma.recipientIdentityEvidence.findFirst({
    where: {
      id: evidenceId,
      verification: {
        envelopeId: options.envelopeId,
      },
    },
  });

  if (!evidence || !evidence.storageType || !evidence.storageData) {
    throw new AppError(AppErrorCode.NOT_FOUND, {
      message: 'Photo not found',
    });
  }

  const bytes = await getFileServerSide({
    type: evidence.storageType,
    data: evidence.storageData,
  });

  return { bytes, mimeType: evidence.mimeType };
};

const readDocumentNameMatch = (documentCheck: unknown): boolean | null => {
  if (documentCheck && typeof documentCheck === 'object' && 'nameMatch' in documentCheck) {
    const { nameMatch } = documentCheck;

    return typeof nameMatch === 'boolean' ? nameMatch : null;
  }

  return null;
};
