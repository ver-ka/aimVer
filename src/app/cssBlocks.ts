export interface CssBlock {
  /** The rule's selector list, split on commas and trimmed. */
  selectors: string[];
  /** Its declarations, name to value, both trimmed (`--bg` to `#1b2230`). */
  props: Record<string, string>;
}

/**
 * The rules of a stylesheet that hold declarations, in file order, with comments removed. A rule inside
 * an at-rule (`@media`) is read like any other: the at-rule's own condition is not kept. Enough for the
 * palette blocks of `globals.css`; not a CSS parser (a `;` or `{` inside a string or url() is not handled).
 */
export function cssBlocks(text: string): CssBlock[] {
  const source = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks: CssBlock[] = [];
  /** Where the text before the next `{` or `}` starts. */
  let from = 0;
  /** The open rules, innermost last: each its head, and whether a rule has opened inside it. */
  const open: { head: string; nested: boolean; bodyFrom: number }[] = [];
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '{') {
      if (open.length > 0) open[open.length - 1].nested = true;
      open.push({ head: source.slice(from, i).trim(), nested: false, bodyFrom: i + 1 });
      from = i + 1;
    } else if (c === '}') {
      const rule = open.pop();
      if (rule === undefined) continue;
      if (!rule.nested && !rule.head.startsWith('@')) {
        blocks.push({ selectors: rule.head.split(',').map((s) => s.trim()).filter((s) => s !== ''), props: declarations(source.slice(rule.bodyFrom, i)) });
      }
      from = i + 1;
    }
  }
  return blocks;
}

function declarations(body: string): Record<string, string> {
  const props: Record<string, string> = {};
  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim();
    if (name !== '') props[name] = part.slice(colon + 1).trim();
  }
  return props;
}
