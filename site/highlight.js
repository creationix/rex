// Syntax highlighting for the site's code. It colours the tokens of the text already in each
// block, so a page without JavaScript shows the same code, uncoloured.
//
//   language-rex, language-rexd   Rex source and domain files
//   language-rext, language-rexc  REXC, as the Rex compiler writes it: each value is its varint
//                                 (or name), then its tag, then a string's body, read left to right
//   language-rx                   RX, as @creationix/rx writes it: a string's body, then the tag,
//                                 then the varint, read right to left
//
// An encoded value is coloured by its tag, with the colours of the RX viewer. A <pre class="tape">
// also draws each value as a segment. encoded() is exported for the live encoder on the home page.

const KEYWORDS = new Set(('when unless for in of do else end break continue and or return while ' +
  'delete type extern mut').split(' '))
const LITERALS = new Set('true false null none inf nan'.split(' '))
const TYPES = new Set('str string int integer num number bool boolean some any'.split(' '))

// One alternative per kind of token, in the order they are tried.
const REX = new RegExp([
  String.raw`(\/\/[^\n]*|\/\*[\s\S]*?\*\/)`, // 1 comment
  String.raw`(\x60(?:[^\x60\\]|\\.)*\x60|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')`, // 2 template or string
  String.raw`(\b(?:0x[0-9a-fA-F]+|0b[01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)`, // 3 number
  String.raw`([A-Za-z_]\w*)`, // 4 a word
].join('|'), 'g')

const escapeHtml = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
const span = (cls, text) => `<span class="${cls}">${escapeHtml(text)}</span>`

function rex(source) {
  let html = ''
  let at = 0
  for (const m of source.matchAll(REX)) {
    const [text, comment, string, number, word] = m
    html += escapeHtml(source.slice(at, m.index))
    at = m.index + text.length
    let cls = ''
    if (comment) cls = 'c'
    else if (string) cls = 's'
    else if (number) cls = 'n'
    else if (KEYWORDS.has(word)) cls = 'k'
    else if (LITERALS.has(word)) cls = 'l'
    else if (TYPES.has(word)) cls = 't'
    html += cls ? span(cls, text) : escapeHtml(text)
  }
  return html + escapeHtml(source.slice(at))
}

// The encodings

const B64 = /[0-9A-Za-z_-]/
const b64 = (digits) => [...digits].reduce((n, c) => n * 64 + '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_'.indexOf(c), 0)

export const TAGS = {
  "'": 'ref', ',': 'str', '+': 'int', '*': 'dec', '$': 'var', '.': 'chain', ':': 'obj', '{': 'obj', '}': 'obj',
  '^': 'ptr', ';': 'arr', '[': 'arr', ']': 'arr', '#': 'idx', '%': 'op',
}
// Tags whose varint is a size, not a value or a name: drawn fainter
const SIZED = new Set(',;:#[{(')

// The characters of text that make up `bytes` UTF-8 bytes, going forward from `from` (dir 1)
// or backward from it (dir -1). Returns the index where they end.
function walkBytes(text, from, bytes, dir) {
  let i = from
  while (bytes > 0 && (dir > 0 ? i < text.length : i > 0)) {
    const ch = dir > 0 ? String.fromCodePoint(text.codePointAt(i)) : text.slice(0, i).match(/.$/su)[0]
    bytes -= new TextEncoder().encode(ch).length
    i += dir * ch.length
  }
  return i
}

// Splits encoded text into tokens: { varint, tag, body } in reading order (left to right in the
// text). REXC reads left to right; RX reads right to left.
function tokens(text, rightToLeft) {
  const out = []
  if (!rightToLeft) {
    let i = 0
    while (i < text.length) {
      if (/\s/.test(text[i])) { out.push({ plain: text[i++] }); continue }
      let j = i
      while (j < text.length && B64.test(text[j])) j++
      if (j === text.length) { out.push({ plain: text.slice(i) }); break }
      const tag = text[j]
      const end = tag === ',' ? walkBytes(text, j + 1, b64(text.slice(i, j)), 1) : j + 1
      out.push({ varint: text.slice(i, j), tag, body: text.slice(j + 1, end) })
      i = end
    }
    return out
  }
  let j = text.length
  while (j > 0) {
    if (/\s/.test(text[j - 1])) { out.push({ plain: text[--j] }); continue }
    let i = j
    while (i > 0 && B64.test(text[i - 1])) i--
    if (i === 0) { out.push({ plain: text.slice(0, j) }); break }
    const tag = text[i - 1]
    const start = tag === ',' ? walkBytes(text, i - 1, b64(text.slice(i, j)), -1) : i - 1
    out.push({ body: text.slice(start, i - 1), tag, varint: text.slice(i, j), rightToLeft: true })
    j = start
  }
  return out.reverse()
}

function token(t) {
  if (t.plain !== undefined) return escapeHtml(t.plain)
  const varint = t.varint ? (SIZED.has(t.tag) ? span('v', t.varint) : escapeHtml(t.varint)) : ''
  const tag = escapeHtml(t.tag)
  const body = t.body ? span('b', t.body) : ''
  const kind = TAGS[t.tag] ?? 'ctl'
  const inner = t.rightToLeft ? body + tag + varint : varint + tag + body
  return `<span class="tk" style="--c:var(--tag-${kind})" title="${kind}">${inner}</span>`
}

export const encoded = (text, rightToLeft) => tokens(text, rightToLeft).map(token).join('')

export function highlight(root = document) {
  for (const code of root.querySelectorAll('code.language-rex, code.language-rexd')) code.innerHTML = rex(code.textContent)
  for (const code of root.querySelectorAll('code.language-rext, code.language-rexc')) code.innerHTML = encoded(code.textContent, false)
  for (const code of root.querySelectorAll('code.language-rx')) code.innerHTML = encoded(code.textContent, true)
}

highlight()
