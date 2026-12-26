import { prisma } from '@documenso/prisma';
import { DocumentDataType, DocumentStatus } from '@prisma/client';

import { IDENTITY_EVIDENCE_RETENTION_DAYS } from '../../../constants/identity-verification';
import { getStorageProvider } from '../../../universal/upload/providers';
import type { JobRunIO } from '../../client/_internal/job';
import type { TPurgeIdentityEvidenceJobDefinition } from './purge-identity-evidence';

const BATCH_SIZE = 200;

export const run = async ({ io }: { payload: TPurgeIdentityEvidenceJobDefinition; io: JobRunIO }) => {
  const retentionDays = IDENTITY_EVIDENCE_RETENTION_DAYS();

  if (retentionDays === 0) {
    return;
  }

  const completedBefore = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

  const evidence = await prisma.recipientIdentityEvidence.findMany({
    where: {
      storageType: {
        not: null,
      },
      verification: {
        envelope: {
          OR: [
            {
              status: DocumentStatus.COMPLETED,
              completedAt: {
                lt: completedBefore,
              },
            },
            {
              status: DocumentStatus.REJECTED,
              updatedAt: {
                lt: completedBefore,
              },
            },
          ],
        },
      },
    },
    select: {
      id: true,
      storageType: true,
      storageData: true,
    },
    take: BATCH_SIZE,
  });

  for (const item of evidence) {
    if (item.storageType === DocumentDataType.S3_PATH && item.storageData) {
      await getStorageProvider()
        .deleteFile(item.storageData)
        .catch((error) => io.logger.error(`Could not delete identity photo ${item.id}: ${String(error)}`));
    }

    // The SHA-256 stays, so the audit log can still be matched against a copy kept elsewhere.
    await prisma.recipientIdentityEvidence.update({
      where: {
        id: item.id,
      },
      data: {
        storageType: null,
        storageData: null,
      },
    });
  }

  io.logger.info(`Purged ${evidence.length} identity verification photos`);
};
