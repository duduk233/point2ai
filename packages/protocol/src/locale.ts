export type Locale = 'zh' | 'en';

/** Batches saved before the field existed were all written in Chinese. */
export const DEFAULT_LOCALE: Locale = 'zh';

/** Accepts BCP 47 tags, POSIX values such as `zh_CN.UTF-8`, and Accept-Language headers. */
export function resolveLocale(tag: string | null | undefined): Locale {
  return /^\s*zh(?:[-_.,;]|\s*$)/i.test(tag ?? '') ? 'zh' : 'en';
}

export function isLocale(value: unknown): value is Locale {
  return value === 'zh' || value === 'en';
}

/** `translator('en')('中文', 'English')`: both wordings stay side by side where they are used. */
export type Translate = (zh: string, en: string) => string;

export function translator(locale: Locale): Translate {
  return (zh, en) => (locale === 'zh' ? zh : en);
}
