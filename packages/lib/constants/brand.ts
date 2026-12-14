import { env } from '../utils/env';
import { APP_I18N_OPTIONS, SUPPORTED_LANGUAGE_CODES, type SupportedLanguageCodes } from './locales';

export const DEFAULT_BRAND_NAME = 'CM Sign';
export const DEFAULT_BRAND_COMPANY_NAME = 'CM Solar & Engenharia';

/**
 * Product name shown everywhere the upstream app says "Documenso".
 *
 * Read at runtime so one image can be deployed under different brands.
 */
export const BRAND_NAME = () => env('NEXT_PUBLIC_BRAND_NAME') || DEFAULT_BRAND_NAME;

export const BRAND_COMPANY_NAME = () => env('NEXT_PUBLIC_BRAND_COMPANY_NAME') || DEFAULT_BRAND_COMPANY_NAME;

/**
 * Optional public site of the brand. When unset, upstream marketing links
 * (documenso.com) are hidden instead of pointing at the upstream project.
 */
export const BRAND_WEBSITE_URL = () => env('NEXT_PUBLIC_BRAND_WEBSITE_URL') || '';

/**
 * Overrides the `--primary` / `--ring` theme colour. Expects the same
 * space-separated HSL triplet format used in `theme.css`, e.g. `49.24 91.02% 51.96%`.
 */
export const BRAND_PRIMARY_HSL = () => env('NEXT_PUBLIC_BRAND_PRIMARY_HSL') || '';

export const BRAND_PRIMARY_FOREGROUND_HSL = () => env('NEXT_PUBLIC_BRAND_PRIMARY_FOREGROUND_HSL') || '';

export const DEFAULT_BRAND_LANGUAGE: SupportedLanguageCodes = 'pt-BR';

/**
 * Language used when the visitor has not picked one (no `lang` cookie) and for
 * account emails that carry no document language.
 *
 * Set `NEXT_PUBLIC_DEFAULT_LANGUAGE=auto` to restore upstream behaviour of
 * detecting it from the browser's `Accept-Language` header.
 */
export const BRAND_DEFAULT_LANGUAGE = (): SupportedLanguageCodes | 'auto' => {
  const value = env('NEXT_PUBLIC_DEFAULT_LANGUAGE');

  if (value === 'auto') {
    return 'auto';
  }

  return SUPPORTED_LANGUAGE_CODES.find((code) => code === value) ?? DEFAULT_BRAND_LANGUAGE;
};

/**
 * Language for content that has no language of its own, such as account emails.
 */
export const BRAND_FALLBACK_LANGUAGE = (): SupportedLanguageCodes => {
  const language = BRAND_DEFAULT_LANGUAGE();

  return language === 'auto' ? APP_I18N_OPTIONS.sourceLang : language;
};

const HSL_TRIPLET = /^\d{1,3}(\.\d+)? \d{1,3}(\.\d+)?% \d{1,3}(\.\d+)?%$/;

/**
 * CSS overriding the default theme colours with the env-configured brand colours,
 * or `null` when none are set. Values are validated because they are injected
 * into a <style> tag.
 */
export const getBrandThemeCss = () => {
  const primary = BRAND_PRIMARY_HSL();
  const primaryForeground = BRAND_PRIMARY_FOREGROUND_HSL();

  const declarations = [
    HSL_TRIPLET.test(primary) ? `--primary: ${primary}; --ring: ${primary};` : '',
    HSL_TRIPLET.test(primaryForeground) ? `--primary-foreground: ${primaryForeground};` : '',
  ].join(' ');

  if (!declarations.trim()) {
    return null;
  }

  return `:root, .dark { ${declarations} }`;
};

/**
 * Optional URLs replacing the bundled logo and icon, so a white-label deploy
 * does not need a rebuild to swap them.
 */
export const BRAND_LOGO_URL = () => env('NEXT_PUBLIC_BRAND_LOGO_URL') || '';

export const BRAND_LOGO_ICON_URL = () => env('NEXT_PUBLIC_BRAND_LOGO_ICON_URL') || '';

/**
 * Luxon format for timestamps printed on the signing certificate and audit log.
 */
export const BRAND_CERTIFICATE_DATE_FORMAT = () =>
  env('NEXT_PUBLIC_CERTIFICATE_DATE_FORMAT') || 'dd/MM/yyyy HH:mm:ss (ZZZZ)';

/**
 * Document defaults applied to organisations created from now on. Existing
 * organisations keep the settings already stored for them.
 */
export const BRAND_DEFAULT_DOCUMENT_TIMEZONE = () =>
  env('NEXT_PUBLIC_DEFAULT_DOCUMENT_TIMEZONE') || 'America/Sao_Paulo';

export const BRAND_DEFAULT_DOCUMENT_DATE_FORMAT = () =>
  env('NEXT_PUBLIC_DEFAULT_DOCUMENT_DATE_FORMAT') || 'dd/MM/yyyy HH:mm';

const PERSONAL_WORKSPACE_NAMES: Partial<Record<SupportedLanguageCodes, { organisation: string; team: string }>> = {
  'pt-BR': {
    organisation: 'Organização Pessoal',
    team: 'Equipe Pessoal',
  },
};

/**
 * Names given to the personal organisation and team created at signup. They are
 * stored as data, so they cannot go through the UI translation catalogues.
 */
export const getPersonalWorkspaceNames = () =>
  PERSONAL_WORKSPACE_NAMES[BRAND_FALLBACK_LANGUAGE()] ?? {
    organisation: 'Personal Organisation',
    team: 'Personal Team',
  };
