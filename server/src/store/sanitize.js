// Discharge summaries are stored in HIS as HTML written by the summary editor. Before the copy keeps one,
// it is reduced to plain formatting: an allow-list of tags, no attributes except table spans, and no
// scripts, styles, links, images, forms or event handlers. Pages must still treat it as untrusted and
// sanitise again when showing it (docs/data-store-plan.md, section 4).

const ALLOWED = new Set([
  'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'small', 'span', 'div', 'hr', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col',
]);
const DROP_WITH_CONTENT = 'script|style|iframe|object|embed|noscript|template|svg|math|head|title|textarea|select|button|form';

export function sanitizeHtml(html) {
  let s = String(html ?? '');
  s = s.replace(/<!--[\s\S]*?(-->|$)/g, '');
  s = s.replace(/<!\[CDATA\[[\s\S]*?(\]\]>|$)/gi, '');
  s = s.replace(/<![^>]*>/g, ''); // doctype and other declarations
  s = s.replace(/<\?[^>]*>/g, ''); // processing instructions (e.g. Word's <?xml ...>)
  s = s.replace(new RegExp(`<\\s*(${DROP_WITH_CONTENT})\\b[\\s\\S]*?<\\s*\\/\\s*\\1\\s*>`, 'gi'), '');
  s = s.replace(/<\s*(\/?)\s*([a-z][a-z0-9:-]*)\b([^>]*)>/gi, (m, close, tag, attrs) => {
    const t = tag.toLowerCase();
    if (!ALLOWED.has(t)) return '';
    if (close) return `</${t}>`;
    const keep = [];
    if (t === 'td' || t === 'th') {
      for (const a of attrs.matchAll(/\b(colspan|rowspan)\s*=\s*["']?(\d{1,2})["']?/gi)) keep.push(`${a[1].toLowerCase()}="${a[2]}"`);
    }
    return `<${t}${keep.length ? ` ${keep.join(' ')}` : ''}>`;
  });
  // Anything that still looks like the start of a tag (unclosed, or left over) becomes text.
  s = s.replace(/<(?!\/?(?:[a-z][a-z0-9]*)(?:\s[^<>]*)?>)/gi, '&lt;');
  return s.trim();
}
