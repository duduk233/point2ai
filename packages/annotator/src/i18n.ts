import { resolveLocale, translator, type Locale } from '@point2ai/protocol';

export const uiLocale: Locale = resolveLocale(globalThis.navigator?.language);
export const tr = translator(uiLocale);
