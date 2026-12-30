'use strict';
// An AI's answer the way it was meant to look. It comes from another machine, so it only ever becomes plain elements: no HTML, no pictures, and a link is shown with where it leads.
const { markdown, bare } = (() => {
  const make = (tag, ...kids) => { const n = document.createElement(tag); n.append(...kids); return n; };
  const MARK = /(`+)(.+?)\1(?!`)|\*\*(?=\S)(.+?)\*\*|~~(?=\S)(.+?)~~|(?<![\w*])\*([^*\s]|[^*\s][^*]*[^*\s])\*(?![\w*])|!?\[([^\]]*)\]\((https?:[^()\s]+)\)/g;
  function inline(s, deep = 0) {
    if (s.length > 5000 || deep > 4) return [s]; const out = []; let at = 0;
    for (const m of s.matchAll(MARK)) {
      out.push(s.slice(at, m.index)); at = m.index + m[0].length;
      if (m[2] !== undefined) out.push(make('code', m[2].replace(/^ (.+) $/, '$1'))); else if (m[3] !== undefined) out.push(make('strong', ...inline(m[3], deep + 1))); else if (m[4] !== undefined) out.push(make('s', ...inline(m[4], deep + 1)));
      else if (m[5] !== undefined) out.push(make('em', ...inline(m[5], deep + 1))); else out.push(m[6] && m[6] !== m[7] ? `${m[6]} (${m[7]})` : m[7]);
    }
    return [...out, s.slice(at)].filter(x => x !== '');
  }
  const FENCE = /^\s*(`{3,}|~{3,})/, HEAD = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/, RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/, ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/, QUOTE = /^ {0,3}>\s?(.*)$/, UNDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
  const table = (l, i) => l[i].includes('|') && l[i + 1]?.includes('|') && l[i + 1].length < 2000 && UNDER.test(l[i + 1]), cells = r => r.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'));
  const starts = (l, i) => FENCE.test(l[i]) || HEAD.test(l[i]) || RULE.test(l[i]) || ITEM.test(l[i]) || QUOTE.test(l[i]) || table(l, i);
  function blocks(l, deep = 0) {
    const out = [];
    for (let i = 0; i < l.length;) {
      const line = l[i]; let m;
      if (!line.trim()) { i++; continue; }
      if (deep > 6) { out.push(make('p', l.slice(i).join('\n'))); break; }
      if ((m = line.match(FENCE))) {
        const code = [], pad = line.match(/^\s*/)[0].length; for (i++; i < l.length && !(l[i].trim().startsWith(m[1]) && !l[i].trim().slice(m[1].length).trim()); i++) code.push(l[i].slice(Math.min(pad, l[i].match(/^\s*/)[0].length))); i++;
        out.push(make('pre', code.join('\n')));
      } else if ((m = line.match(HEAD))) { out.push(make(m[1].length < 3 ? 'h4' : 'h5', ...inline(m[2]))); i++; } else if (RULE.test(line)) { out.push(make('hr')); i++; } else if (table(l, i)) {
        const row = (tag, r, n) => make('tr', ...Array.from({ length: n }, (_, k) => make(tag, ...inline(cells(r)[k] ?? '')))), n = cells(line).length, body = []; let k = i + 2;
        for (; k < l.length && l[k].includes('|') && l[k].trim(); k++) body.push(row('td', l[k], n));
        const box = make('div', make('table', make('thead', row('th', line, n)), make('tbody', ...body))); box.className = 'table'; out.push(box); i = k;
      } else if ((m = line.match(ITEM))) {
        const deepness = m[1].length, many = /\d/.test(m[2]), list = make(many ? 'ol' : 'ul'); if (many) list.start = Number.parseInt(m[2], 10);
        for (let x; i < l.length && (x = l[i].match(ITEM)) && x[1].length <= deepness + 1 && /\d/.test(x[2]) === many && !RULE.test(l[i]);) {
          const inner = [x[3]], pad = x[1].length + 2; // what belongs to it is set further in
          for (i++; i < l.length; i++) { const far = l[i].match(/^\s*/)[0].length; if (l[i].trim() ? far < pad && !(inner.at(-1).trim() && !starts(l, i)) : !(l[i + 1]?.trim() && l[i + 1].match(/^\s*/)[0].length >= pad)) break; inner.push(l[i].slice(Math.min(far, x[1].length + x[2].length + 1))); }
          const kids = blocks(inner, deep + 1); list.append(make('li', ...(kids[0]?.tagName === 'P' ? [...kids[0].childNodes, ...kids.slice(1)] : kids)));
          let k = i; while (k < l.length && !l[k].trim()) k++; if (k > i && l[k]?.match(ITEM)) i = k; // a blank line between two of them
        }
        out.push(list);
      } else if (QUOTE.test(line)) { const inner = []; for (; i < l.length && (m = l[i].match(QUOTE)); i++) inner.push(m[1]); out.push(make('blockquote', ...blocks(inner, deep + 1))); } else {
        const words = [line]; for (i++; i < l.length && l[i].trim() && !starts(l, i); i++) words.push(l[i]); out.push(make('p', ...inline(words.join('\n').trim())));
      }
    }
    return out;
  }
  return { markdown: text => blocks(text.replaceAll('\r', '').replaceAll('\t', '    ').split('\n')),
    // The same words in one line, for the small screen on a machine's card.
    bare: text => text.replace(/```\w*/g, ' ').replace(/\*\*|`/g, '').replace(/(^|\s)#{1,6}\s/g, '$1').replace(/\|(?:\s*:?-{3,}:?\s*\|)+/g, ' ').replace(/\s*\|\s*/g, ' ').trim() };
})();
