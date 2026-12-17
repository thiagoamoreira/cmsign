import { getEnvelopeIdentityVerifications } from '@documenso/lib/server-only/identity-verification/manage-envelope-identity-verifications';

import { authenticatedProcedure } from '../trpc';
import { ZFindEnvelopeIdentityVerificationsRequestSchema } from './identity-verification.types';

export const findEnvelopeIdentityVerificationsRoute = authenticatedProcedure
  .input(ZFindEnvelopeIdentityVerificationsRequestSchema)
  .query(async ({ input, ctx }) => {
    const { envelopeId } = input;

    return await getEnvelopeIdentityVerifications({
      envelopeId,
      userId: ctx.user.id,
      teamId: ctx.teamId,
    });
  });
