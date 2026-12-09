// The sidebars of a prose page (/_layout.html): "Contents" on the left, the page's sections,
// which revision writes ({{toc}}), and "On this page" on the right, the parts (h3) of the
// section being read. Both follow the reader as they scroll.

const article = document.querySelector('.doc > article')
const contents = document.querySelector('.doc .contents nav')
const outline = document.querySelector('.doc .outline nav')
const path = location.pathname.replace(/\.html$/, '.md')

const link = (href, text) => {
  const li = document.createElement('li')
  const a = document.createElement('a')
  a.href = href
  a.textContent = text
  li.append(a)
  return li
}
const title = (h) => h.textContent.replace(/^#\s*/, '').trim()

// The current section of the site, in the header
for (const a of document.querySelectorAll('.site-nav a')) {
  const section = new URL(a.href, location.href)
  if (section.origin === location.origin && section.pathname.replace(/\.html$/, '.md') === path) a.setAttribute('aria-current', 'page')
}

// A link to each heading, shown on hover
for (const h of article.querySelectorAll('h2[id], h3[id], h4[id]')) {
  const a = document.createElement('a')
  a.className = 'anchor'
  a.href = `#${h.id}`
  a.textContent = '#'
  a.setAttribute('aria-hidden', 'true')
  h.prepend(a)
}

const h2s = [...article.querySelectorAll('h2[id]')]

// The section being read: the last heading above the top of the window
function follow() {
  const top = 90
  let current = null
  for (const h of h2s) if (h.getBoundingClientRect().top < top) current = h
  for (const a of document.querySelectorAll('.doc aside a.here')) a.classList.remove('here')
  if (current) contents.querySelector(`a[href="#${CSS.escape(current.id)}"]`)?.classList.add('here')
  const parts = []
  for (let el = current?.nextElementSibling; el && el.tagName !== 'H2'; el = el.nextElementSibling) {
    if (el.tagName === 'H3' && el.id) parts.push(el)
  }
  const key = current?.id ?? ''
  if (outline.dataset.section !== key) {
    outline.dataset.section = key
    const ol = document.createElement('ol')
    ol.append(...parts.map((h) => link(`#${h.id}`, title(h))))
    outline.replaceChildren(ol)
    outline.parentElement.hidden = parts.length === 0
  }
  let part = null
  for (const h of parts) if (h.getBoundingClientRect().top < top) part = h
  if (part) outline.querySelector(`a[href="#${CSS.escape(part.id)}"]`)?.classList.add('here')
}
let pending = false
addEventListener('scroll', () => {
  if (pending) return
  pending = true
  requestAnimationFrame(() => {
    pending = false
    follow()
  })
}, { passive: true })
follow()

// On a phone the contents start folded
if (matchMedia('(max-width: 860px)').matches) document.querySelector('.doc .contents details').open = false
