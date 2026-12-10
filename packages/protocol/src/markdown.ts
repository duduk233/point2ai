function longestBacktickRun(text: string): number {
  let max = 0;
  for (const m of text.matchAll(/`+/g)) {
    if (m[0].length > max) max = m[0].length;
  }
  return max;
}

/** Inline code span that stays valid even if `text` itself contains backticks. */
export function inlineCode(text: string): string {
  const single = text.replace(/[\r\n]+/g, ' ');
  const fence = '`'.repeat(longestBacktickRun(single) + 1);
  const pad = single.startsWith('`') || single.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${single}${pad}${fence}`;
}

/** Fenced code block whose fence is always longer than any backtick run inside `text`. */
export function codeBlock(text: string, lang: string, indent = ''): string[] {
  const fence = '`'.repeat(Math.max(3, longestBacktickRun(text) + 1));
  return [
    `${indent}${fence}${lang}`,
    ...text.split(/\r?\n/).map((line) => `${indent}${line}`),
    `${indent}${fence}`,
  ];
}

/** Render a multi-line note as a Markdown blockquote. */
export function quoteBlock(text: string): string[] {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => (line.trim().length > 0 ? `> ${line.trimEnd()}` : '>'));
}

export function numbered(items: readonly string[]): string {
  return items.map((s, i) => `${i + 1}. ${s}`).join('\n');
}
