import { resetRecipientIdentityAttempts } from '@documenso/lib/server-only/identity-verification/manage-envelope-identity-verifications';

import { ZGenericSuccessResponse } from '../schema';
import { authenticatedProcedure } from '../trpc';
import { ZRecipientIdentityActionRequestSchema } from './identity-verification.types';

export const resetRecipientIdentityAttemptsRoute = authenticatedProcedure
  .input(ZRecipientIdentityActionRequestSchema)
  .mutation(async ({ input, ctx }) => {
    const { envelopeId, recipientId } = input;

    ctx.logger.info({
      input: {
        envelopeId,
        recipientId,
      },
    });

    await resetRecipientIdentityAttempts({
      envelopeId,
      recipientId,
      userId: ctx.user.id,
      teamId: ctx.teamId,
      user: ctx.user,
      requestMetadata: ctx.metadata,
    });

    return ZGenericSuccessResponse;
  });
