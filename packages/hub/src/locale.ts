import { resolveLocale, translator, type Locale, type Translate } from '@point2ai/protocol';

/** Terminal and tool messages follow POINT2AI_LANG, then the usual POSIX variables. */
export function systemLocale(env: NodeJS.ProcessEnv = process.env): Locale {
  return resolveLocale(
    env.POINT2AI_LANG ||
      env.LC_ALL ||
      env.LC_MESSAGES ||
      env.LANG ||
      Intl.DateTimeFormat().resolvedOptions().locale,
  );
}

export const tr: Translate = (zh, en) => translator(systemLocale())(zh, en);
