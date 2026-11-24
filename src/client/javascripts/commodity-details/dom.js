export function createElement(tag, text, className) {
  const node = document.createElement(tag)
  if (text) {
    node.textContent = text
  }
  if (className) {
    node.className = className
  }
  return node
}

export function closeOptions(input, options) {
  options.hidden = true
  input.setAttribute('aria-expanded', 'false')
  input.removeAttribute('aria-activedescendant')
  return -1
}

export function highlightOption(input, options, index) {
  options.querySelectorAll('[role="option"]').forEach((item, i) => {
    item.setAttribute('aria-selected', String(i === index))
  })
  const active = options.children[index]
  if (active) {
    input.setAttribute('aria-activedescendant', active.id)
    active.scrollIntoView({ block: 'nearest' })
  }
}
