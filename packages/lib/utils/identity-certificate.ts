import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';

import type { DocumentAuditLogByType } from '../types/document-audit-logs';

type IdentityCertificateLogs = {
  DOCUMENT_ACCESS_AUTH_IDENTITY_VERIFIED: DocumentAuditLogByType<'DOCUMENT_ACCESS_AUTH_IDENTITY_VERIFIED'>[];
  DOCUMENT_ACCESS_AUTH_IDENTITY_APPROVED: DocumentAuditLogByType<'DOCUMENT_ACCESS_AUTH_IDENTITY_APPROVED'>[];
};

/**
 * Authentication level printed on the signing certificate for a recipient who passed CM Sign
 * identity verification, or null when they did not go through it.
 */
export const getIdentityCertificateAuthLevel = (
  translate: (descriptor: MessageDescriptor) => string,
  auditLogs: IdentityCertificateLogs,
  recipientId: number,
): string | null => {
  const verified = auditLogs.DOCUMENT_ACCESS_AUTH_IDENTITY_VERIFIED.filter(
    (log) => log.data.recipientId === recipientId,
  ).at(-1);

  const approved = auditLogs.DOCUMENT_ACCESS_AUTH_IDENTITY_APPROVED.filter(
    (log) => log.data.recipientId === recipientId,
  ).at(-1);

  if (verified) {
    const score = verified.data.faceMatchScore;

    if (verified.data.method === 'FACE_MATCH' && typeof score === 'number') {
      const percentage = Math.round(score * 100);

      return translate(msg`Identity verification: ID document, live selfie and face match (${percentage}%)`);
    }

    if (verified.data.liveness) {
      return translate(msg`Identity verification: ID document and live selfie`);
    }

    return translate(msg`Identity verification: ID document and selfie`);
  }

  if (approved) {
    return translate(msg`Identity verification: ID document and selfie, approved manually by the sender`);
  }

  return null;
};
