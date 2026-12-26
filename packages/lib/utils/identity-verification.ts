import { DocumentAuth, type TDocumentAuth } from '../types/document-auth';

export type TIdentityVerificationMethod = 'SELFIE' | 'FACE_MATCH';

export type TIdentityChallengeStep = 'front' | 'left' | 'right' | 'up';

export const IDENTITY_AUTH_TYPES: readonly TDocumentAuth[] = [
  DocumentAuth.IDENTITY_SELFIE,
  DocumentAuth.IDENTITY_FACE_MATCH,
];

export const isIdentityAuthType = (authType: string) => IDENTITY_AUTH_TYPES.some((type) => type === authType);

/**
 * The identity check a recipient must pass, from their derived access auth. Face match wins when
 * both are present, because it includes the selfie check.
 */
export const getIdentityVerificationMethod = (accessAuth: readonly string[]): TIdentityVerificationMethod | null => {
  if (accessAuth.includes(DocumentAuth.IDENTITY_FACE_MATCH)) {
    return 'FACE_MATCH';
  }

  if (accessAuth.includes(DocumentAuth.IDENTITY_SELFIE)) {
    return 'SELFIE';
  }

  return null;
};

/**
 * The two identity options are alternatives: picking one in the access select drops the other.
 */
export const keepSingleIdentityAuthType = <T extends string>(previous: readonly T[], next: readonly T[]): T[] => {
  const added = next.filter((value) => !previous.includes(value));
  const addedIdentity = added.find((value) => isIdentityAuthType(value));

  if (!addedIdentity) {
    return [...next];
  }

  return next.filter((value) => !isIdentityAuthType(value) || value === addedIdentity);
};

/**
 * Live selfie: always starts facing the camera, then two different random movements.
 */
export const createIdentityChallenge = (randomIndex: (max: number) => number): TIdentityChallengeStep[] => {
  const pool: TIdentityChallengeStep[] = ['left', 'right', 'up'];

  const first = pool.splice(randomIndex(pool.length), 1)[0];
  const second = pool[randomIndex(pool.length)];

  return ['front', first, second];
};

export const detectImageMimeType = (bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null => {
  if (bytes.length < 12) {
    return null;
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  if (pngSignature.every((byte, index) => bytes[index] === byte)) {
    return 'image/png';
  }

  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));

  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return 'image/webp';
  }

  return null;
};
