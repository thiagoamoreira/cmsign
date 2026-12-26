import { createHash } from 'node:crypto';

import { prisma } from '@documenso/prisma';
import { Prisma, RecipientIdentityVerificationStatus } from '@prisma/client';
import { z } from 'zod';

import {
  IDENTITY_CHALLENGE_TTL_MS,
  IDENTITY_FACE_MATCH_MIN_SCORE,
  IDENTITY_MAX_ATTEMPTS,
  IDENTITY_MAX_FRAME_BYTES,
  IDENTITY_MAX_FRAMES,
  IDENTITY_MAX_IMAGE_BYTES,
  IDENTITY_MAX_SELFIES,
  IDENTITY_MIN_FRAMES,
} from '../../constants/identity-verification';
import { AppError, AppErrorCode } from '../../errors/app-error';
import { DOCUMENT_AUDIT_LOG_TYPE } from '../../types/document-audit-logs';
import type { RequestMetadata } from '../../universal/extract-request-metadata';
import { putFileServerSide } from '../../universal/upload/put-file.server';
import { createDocumentAuditLogData } from '../../utils/document-audit-logs';
import { detectImageMimeType } from '../../utils/identity-verification';
import {
  checkDocument,
  checkLiveness,
  isFaceServiceEnabled,
  type TDocumentCheckResult,
  type TLivenessResult,
} from './face-service';
import { getRecipientIdentityContext } from './get-recipient-identity-context';
import { IDENTITY_VERIFICATION_BLOCKED } from './start-identity-challenge';

const ZChallengeSchema = z.array(z.enum(['front', 'left', 'right', 'up'])).min(1);

export type SubmitIdentityEvidenceOptions = {
  token: string;
  consent: boolean;
  documentFront: Uint8Array | null;
  documentBack: Uint8Array | null;
  /**
   * Photos of the face, used only when the face service is off (no live selfie).
   */
  selfies: Uint8Array[];
  /**
   * Frames of the live selfie, in order, each tagged with the challenge step it was taken in.
   */
  frames: { image: Uint8Array; step: number }[];
  requestMetadata?: RequestMetadata;
};

export type TIdentityFailureReason =
  | 'NOT_A_DOCUMENT'
  | 'NAME_NOT_FOUND'
  | 'MOVEMENT'
  | 'FACE_MISMATCH'
  | 'SERVICE_UNAVAILABLE';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const invalid = (message: string) => new AppError(AppErrorCode.INVALID_BODY, { message });

export const assertIdentityImage = (bytes: Uint8Array, label: string, maxBytes: number) => {
  const mimeType = detectImageMimeType(bytes);

  if (!mimeType) {
    throw invalid(`${label} must be a JPEG, PNG or WebP image`);
  }

  if (bytes.length > maxBytes) {
    throw invalid(`${label} is too large`);
  }

  return mimeType;
};

/**
 * Stores the photos of one verification attempt and decides it. Every attempt counts, even when the
 * face service rejects it, and the recipient is blocked after the last allowed one until a team member
 * reviews the photos.
 */
export const submitIdentityEvidence = async ({
  token,
  consent,
  documentFront,
  documentBack,
  selfies,
  frames,
  requestMetadata,
}: SubmitIdentityEvidenceOptions) => {
  const context = await getRecipientIdentityContext({ token });

  if (!context || !context.method || !context.isActionable) {
    throw new AppError(AppErrorCode.NOT_FOUND, {
      message: 'Identity verification not found',
    });
  }

  const { recipient, envelope, method } = context;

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

  if (!consent) {
    throw invalid('Consent is required');
  }

  if (!documentFront) {
    throw invalid('The front of the ID document is required');
  }

  const isLive = isFaceServiceEnabled();

  if (method === 'FACE_MATCH' && !isLive) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, {
      message: 'Face matching is not available on this server',
    });
  }

  const photos: { kind: string; bytes: Uint8Array; mimeType: string }[] = [
    {
      kind: 'document_front',
      bytes: documentFront,
      mimeType: assertIdentityImage(documentFront, 'Document front', IDENTITY_MAX_IMAGE_BYTES),
    },
  ];

  if (documentBack) {
    photos.push({
      kind: 'document_back',
      bytes: documentBack,
      mimeType: assertIdentityImage(documentBack, 'Document back', IDENTITY_MAX_IMAGE_BYTES),
    });
  }

  let liveness: TLivenessResult | null = null;
  let documentCheck: TDocumentCheckResult | null = null;

  if (isLive) {
    // A static photo must never stand in for the live selfie when the service can check movement.
    if (frames.length < IDENTITY_MIN_FRAMES || frames.length > IDENTITY_MAX_FRAMES) {
      throw invalid('Invalid number of selfie frames');
    }

    const verification = context.verification;
    const challenge = ZChallengeSchema.safeParse(verification?.challenge);
    const issuedAt = verification?.challengeIssuedAt?.getTime() ?? 0;

    if (!verification || !challenge.success || Date.now() - issuedAt > IDENTITY_CHALLENGE_TTL_MS) {
      throw new AppError(AppErrorCode.EXPIRED_CODE, {
        message: 'The live selfie expired, start again',
      });
    }

    for (const frame of frames) {
      if (!Number.isInteger(frame.step) || frame.step < 0 || frame.step >= challenge.data.length) {
        throw invalid('Selfie frame outside the challenge');
      }

      if (detectImageMimeType(frame.image) !== 'image/jpeg' || frame.image.length > IDENTITY_MAX_FRAME_BYTES) {
        throw invalid('Invalid selfie frame');
      }
    }

    // Single use: only the request that clears this exact challenge may use it.
    const claimed = await prisma.recipientIdentityVerification.updateMany({
      where: {
        id: verification.id,
        challengeIssuedAt: verification.challengeIssuedAt,
      },
      data: {
        challenge: Prisma.DbNull,
        challengeIssuedAt: null,
      },
    });

    if (claimed.count === 0) {
      throw new AppError(AppErrorCode.EXPIRED_CODE, {
        message: 'The live selfie expired, start again',
      });
    }

    documentCheck = await checkDocument({
      front: documentFront,
      back: documentBack,
      name: recipient.name,
    });

    if (documentCheck.isDocument && documentCheck.nameMatch !== false) {
      liveness = await checkLiveness({
        document: method === 'FACE_MATCH' ? documentFront : null,
        frames,
        challenge: challenge.data,
      });
    }

    // A failed attempt still keeps one frame per movement, so a team member can review it and approve.
    const selfieFrameIndexes = liveness?.live
      ? liveness.best
      : challenge.data.flatMap((_, step) => {
          const stepFrames = frames.flatMap((frame, index) => (frame.step === step ? [index] : []));

          return stepFrames.length > 0 ? [stepFrames[Math.floor(stepFrames.length / 2)]] : [];
        });

    selfieFrameIndexes.forEach((frameIndex, index) => {
      photos.push({
        kind: `selfie_${index + 1}`,
        bytes: frames[frameIndex].image,
        mimeType: 'image/jpeg',
      });
    });
  } else {
    if (selfies.length < 1 || selfies.length > IDENTITY_MAX_SELFIES) {
      throw invalid(`Send 1 to ${IDENTITY_MAX_SELFIES} selfies`);
    }

    selfies.forEach((selfie, index) => {
      photos.push({
        kind: `selfie_${index + 1}`,
        bytes: selfie,
        mimeType: assertIdentityImage(selfie, 'Selfie', IDENTITY_MAX_IMAGE_BYTES),
      });
    });
  }

  const verification = await prisma.recipientIdentityVerification.upsert({
    where: {
      recipientId: recipient.id,
    },
    create: {
      recipientId: recipient.id,
      envelopeId: envelope.id,
    },
    update: {},
  });

  // Counted before deciding, so parallel submissions cannot exceed the limit.
  const counted = await prisma.recipientIdentityVerification.updateMany({
    where: {
      id: verification.id,
      status: RecipientIdentityVerificationStatus.PENDING,
      attempts: {
        lt: IDENTITY_MAX_ATTEMPTS,
      },
    },
    data: {
      attempts: {
        increment: 1,
      },
    },
  });

  if (counted.count === 0) {
    throw new AppError(IDENTITY_VERIFICATION_BLOCKED, {
      message: 'Too many attempts',
      statusCode: 423,
    });
  }

  const { attempts: attempt } = await prisma.recipientIdentityVerification.findUniqueOrThrow({
    where: {
      id: verification.id,
    },
    select: {
      attempts: true,
    },
  });

  const evidence: { kind: string; sha256: string }[] = [];

  for (const photo of photos) {
    const stored = await putFileServerSide({
      name: `identity-${verification.id}-${attempt}-${photo.kind}.${photo.mimeType.split('/')[1]}`,
      type: photo.mimeType,
      arrayBuffer: async () => Promise.resolve(photo.bytes),
    });

    const hash = sha256(photo.bytes);

    await prisma.recipientIdentityEvidence.create({
      data: {
        verificationId: verification.id,
        attempt,
        kind: photo.kind,
        storageType: stored.type,
        storageData: stored.data,
        mimeType: photo.mimeType,
        sha256: hash,
        size: photo.bytes.length,
      },
    });

    evidence.push({ kind: photo.kind, sha256: hash });
  }

  const score = liveness?.score ?? null;
  const minScore = IDENTITY_FACE_MATCH_MIN_SCORE();

  let failure: TIdentityFailureReason | null = null;

  if (documentCheck && !documentCheck.isDocument) {
    failure = documentCheck.reason?.includes('face service') ? 'SERVICE_UNAVAILABLE' : 'NOT_A_DOCUMENT';
  } else if (documentCheck?.nameMatch === false) {
    failure = 'NAME_NOT_FOUND';
  } else if (liveness && !liveness.live) {
    failure = liveness.reason?.includes('unavailable') ? 'SERVICE_UNAVAILABLE' : 'MOVEMENT';
  } else if (method === 'FACE_MATCH' && (score === null || score < minScore)) {
    failure = 'FACE_MISMATCH';
  }

  const auditData = {
    recipientId: recipient.id,
    recipientName: recipient.name,
    recipientEmail: recipient.email,
    method,
    attempt,
    liveness: Boolean(liveness),
    faceMatchScore: score,
    reason: failure ? (liveness?.reason ?? documentCheck?.reason ?? failure.toLowerCase()) : null,
    documentNameMatch: documentCheck?.nameMatch ?? null,
    documentEvidence: documentCheck?.evidence ?? [],
    evidence,
  };

  const storedDocumentCheck = documentCheck
    ? {
        isDocument: documentCheck.isDocument,
        nameMatch: documentCheck.nameMatch,
        evidence: documentCheck.evidence,
      }
    : Prisma.DbNull;

  const now = new Date();

  if (!failure) {
    await prisma.$transaction([
      prisma.recipientIdentityVerification.update({
        where: {
          id: verification.id,
        },
        data: {
          status: RecipientIdentityVerificationStatus.VERIFIED,
          verifiedAt: now,
          consentAt: now,
          faceMatchScore: score,
          documentCheck: storedDocumentCheck,
          ipAddress: requestMetadata?.ipAddress ?? null,
          userAgent: requestMetadata?.userAgent?.slice(0, 300) ?? null,
        },
      }),
      prisma.documentAuditLog.create({
        data: createDocumentAuditLogData({
          type: DOCUMENT_AUDIT_LOG_TYPE.DOCUMENT_ACCESS_AUTH_IDENTITY_VERIFIED,
          envelopeId: envelope.id,
          requestMetadata,
          user: {
            email: recipient.email,
            name: recipient.name,
          },
          data: auditData,
        }),
      }),
    ]);

    return {
      verified: true,
      blocked: false,
      reason: null,
      attemptsLeft: Math.max(0, IDENTITY_MAX_ATTEMPTS - attempt),
    };
  }

  const isBlocked = attempt >= IDENTITY_MAX_ATTEMPTS;

  await prisma.$transaction([
    prisma.recipientIdentityVerification.update({
      where: {
        id: verification.id,
      },
      data: {
        status: isBlocked ? RecipientIdentityVerificationStatus.BLOCKED : RecipientIdentityVerificationStatus.PENDING,
        consentAt: now,
        faceMatchScore: score,
        documentCheck: storedDocumentCheck,
        ipAddress: requestMetadata?.ipAddress ?? null,
        userAgent: requestMetadata?.userAgent?.slice(0, 300) ?? null,
      },
    }),
    prisma.documentAuditLog.create({
      data: createDocumentAuditLogData({
        type: DOCUMENT_AUDIT_LOG_TYPE.DOCUMENT_ACCESS_AUTH_IDENTITY_FAILED,
        envelopeId: envelope.id,
        requestMetadata,
        user: {
          email: recipient.email,
          name: recipient.name,
        },
        data: auditData,
      }),
    }),
  ]);

  return {
    verified: false,
    blocked: isBlocked,
    reason: failure,
    attemptsLeft: Math.max(0, IDENTITY_MAX_ATTEMPTS - attempt),
  };
};
