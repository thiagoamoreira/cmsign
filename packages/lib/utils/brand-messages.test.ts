import { afterEach, describe, expect, it, vi } from 'vitest';

import { applyBrandToMessages } from './brand-messages';

describe('applyBrandToMessages', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rebrands plain, placeholder and plural compiled messages', () => {
    vi.stubEnv('NEXT_PUBLIC_BRAND_NAME', 'Acme Sign');
    vi.stubEnv('NEXT_PUBLIC_BRAND_COMPANY_NAME', 'Acme Ltda');

    const messages = applyBrandToMessages({
      plain: 'Welcome to Documenso',
      placeholder: ['Join ', ['organisationName'], ' on Documenso'],
      plural: [['count', 'plural', { one: ['# Documenso doc'], other: ['# Documenso docs'] }]],
      footer: 'Documenso, Inc. 2261 Market Street, #5211, San Francisco, CA 94114, USA',
    });

    expect(messages).toEqual({
      plain: 'Welcome to Acme Sign',
      placeholder: ['Join ', ['organisationName'], ' on Acme Sign'],
      plural: [['count', 'plural', { one: ['# Acme Sign doc'], other: ['# Acme Sign docs'] }]],
      footer: 'Acme Ltda ',
    });
  });

  it('falls back to the default brand when unset', () => {
    vi.stubEnv('NEXT_PUBLIC_BRAND_NAME', '');

    expect(applyBrandToMessages({ title: 'Sign Document - Documenso' })).toEqual({
      title: 'Sign Document - CM Sign',
    });
  });
});
