// An editable code block: a transparent textarea laid over the highlighted <pre>, which is
// repainted as the text changes. The page is the same without JavaScript, only not editable.

import { highlight } from '/site/highlight.js'

export function editable(pre, label, onChange) {
  const code = pre.querySelector('code')
  const box = document.createElement('div')
  box.className = 'editor'
  const area = document.createElement('textarea')
  area.value = code.textContent
  area.spellcheck = false
  area.autocapitalize = 'off'
  area.setAttribute('aria-label', label)
  pre.replaceWith(box)
  box.append(pre, area)
  pre.setAttribute('aria-hidden', 'true')

  const paint = () => {
    // A final newline keeps the <pre> as tall as the textarea when the text ends with one
    code.textContent = `${area.value}\n`
    highlight(pre)
    onChange(area.value)
  }
  area.addEventListener('input', paint)
  area.addEventListener('scroll', () => {
    pre.scrollLeft = area.scrollLeft
  })
  paint()
  return area
}
