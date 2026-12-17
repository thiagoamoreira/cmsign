import { z } from 'zod';

import type { JobDefinition } from '../../client/_internal/job';

const PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION_ID = 'internal.purge-identity-evidence';

const PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION_SCHEMA = z.object({});

export type TPurgeIdentityEvidenceJobDefinition = z.infer<typeof PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION_SCHEMA>;

/**
 * CM Sign: deletes identity verification photos once the retention period after the document was
 * completed has passed. Does nothing while NEXT_PRIVATE_IDENTITY_EVIDENCE_RETENTION_DAYS is unset.
 */
export const PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION = {
  id: PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION_ID,
  name: 'Purge Identity Evidence',
  version: '1.0.0',
  trigger: {
    name: PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION_ID,
    schema: PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION_SCHEMA,
    cron: '17 3 * * *', // Daily at 03:17.
  },
  handler: async ({ payload, io }) => {
    const handler = await import('./purge-identity-evidence.handler');

    await handler.run({ payload, io });
  },
} as const satisfies JobDefinition<
  typeof PURGE_IDENTITY_EVIDENCE_JOB_DEFINITION_ID,
  TPurgeIdentityEvidenceJobDefinition
>;
