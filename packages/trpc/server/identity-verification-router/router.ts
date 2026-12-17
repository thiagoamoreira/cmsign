import { router } from '../trpc';
import { approveRecipientIdentityRoute } from './approve-recipient-identity';
import { findEnvelopeIdentityVerificationsRoute } from './find-envelope-identity-verifications';
import { resetRecipientIdentityAttemptsRoute } from './reset-recipient-identity-attempts';

/**
 * CM Sign identity verification, for team members reviewing an envelope's recipients.
 */
export const identityVerificationRouter = router({
  find: findEnvelopeIdentityVerificationsRoute,
  approve: approveRecipientIdentityRoute,
  reset: resetRecipientIdentityAttemptsRoute,
});
