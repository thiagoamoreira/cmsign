import { describe, expect, it } from 'vitest';

import {
  createIdentityChallenge,
  detectImageMimeType,
  getIdentityVerificationMethod,
  keepSingleIdentityAuthType,
} from './identity-verification';

describe('getIdentityVerificationMethod', () => {
  it('prefers face match and ignores unrelated access methods', () => {
    expect(getIdentityVerificationMethod(['ACCOUNT', 'IDENTITY_SELFIE', 'IDENTITY_FACE_MATCH'])).toBe('FACE_MATCH');
    expect(getIdentityVerificationMethod(['TWO_FACTOR_AUTH', 'IDENTITY_SELFIE'])).toBe('SELFIE');
    expect(getIdentityVerificationMethod(['ACCOUNT'])).toBeNull();
  });
});

describe('keepSingleIdentityAuthType', () => {
  it('drops the previous identity option when the other one is picked', () => {
    expect(
      keepSingleIdentityAuthType(['ACCOUNT', 'IDENTITY_SELFIE'], ['ACCOUNT', 'IDENTITY_SELFIE', 'IDENTITY_FACE_MATCH']),
    ).toEqual(['ACCOUNT', 'IDENTITY_FACE_MATCH']);
    expect(keepSingleIdentityAuthType(['IDENTITY_SELFIE'], ['IDENTITY_SELFIE', 'ACCOUNT'])).toEqual([
      'IDENTITY_SELFIE',
      'ACCOUNT',
    ]);
  });
});

describe('createIdentityChallenge', () => {
  it('starts facing the camera and asks for two different movements', () => {
    const steps = createIdentityChallenge((max) => max - 1);

    expect(steps[0]).toBe('front');
    expect(new Set(steps).size).toBe(3);
    expect(steps).toEqual(['front', 'up', 'right']);
  });
});

describe('detectImageMimeType', () => {
  it('reads the file signature instead of trusting the declared type', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const pdf = new TextEncoder().encode('%PDF-1.7 fake image');

    expect(detectImageMimeType(jpeg)).toBe('image/jpeg');
    expect(detectImageMimeType(pdf)).toBeNull();
  });
});
