import { BRAND_COMPANY_NAME, BRAND_NAME } from '../constants/brand';

const UPSTREAM_NAME = /Documenso/g;
const UPSTREAM_COMPANY = /Documenso, Inc\./g;
const UPSTREAM_ADDRESS = /2261 Market Street, #5211, San Francisco, CA 94114, USA/g;

export const brandText = (text: string) =>
  text
    .replace(UPSTREAM_ADDRESS, '')
    .replace(UPSTREAM_COMPANY, BRAND_COMPANY_NAME())
    .replace(UPSTREAM_NAME, BRAND_NAME());

const brandCompiledMessage = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return brandText(value);
  }

  if (Array.isArray(value)) {
    return value.map(brandCompiledMessage);
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, brandCompiledMessage(inner)]));
  }

  return value;
};

/**
 * Rebrands every catalogue string at load time instead of editing the upstream
 * source messages. Editing the sources would change the Lingui message ids, drop
 * every existing translation of those strings and conflict on each upstream merge.
 */
export const applyBrandToMessages = <T extends Record<string, unknown>>(messages: T): T => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return Object.fromEntries(Object.entries(messages).map(([id, message]) => [id, brandCompiledMessage(message)])) as T;
};
