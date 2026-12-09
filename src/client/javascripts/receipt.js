function addDisclosure(content, anchor, label) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className =
    'app-receipt-action govuk-link govuk-!-margin-top-1 govuk-!-display-none-print'
  button.setAttribute('aria-controls', content.id)
  anchor.after(button)

  function display(expanded) {
    const text = expanded ? 'Show less' : 'Show more'
    button.textContent = text
    button.setAttribute('aria-label', `${text} ${label}`)
    button.setAttribute('aria-expanded', String(expanded))
    content.classList.toggle('app-receipt-collapsed', !expanded)
  }
  button.addEventListener('click', () =>
    display(button.getAttribute('aria-expanded') === 'false')
  )
  display(false)
  return button
}

function enhanceGoods(receipt) {
  const table = receipt.querySelector('#receipt-goods')
  const extra = [...table.querySelectorAll('tbody tr')].slice(2)
  if (extra.length) {
    extra.forEach((row) => row.classList.add('app-receipt-extra'))
    addDisclosure(table, table.parentElement, 'goods')
  }
}

function enhanceReferences(list) {
  const items = [...list.children]
  if (items.length < 2 || !window.ResizeObserver) {
    return
  }
  const button = addDisclosure(list, list, list.getAttribute('aria-label'))
  function measure() {
    // Let the browser lay out all the references in the current font and width.
    list.classList.remove('app-receipt-collapsed')
    const firstLine = items[0].getBoundingClientRect().top
    const firstOverflow = items.findIndex(
      (item) => item.getBoundingClientRect().top > firstLine
    )
    let visibleCount = firstOverflow === -1 ? items.length : firstOverflow
    const next = items[visibleCount]
    const separator = next?.querySelector('.app-receipt-reference-separator')
    if (separator) {
      // The last visible reference may fit once its trailing comma is hidden.
      separator.hidden = true
      if (next.getBoundingClientRect().top === firstLine) {
        visibleCount++
      }
      separator.hidden = false
    }
    items.forEach((item, index) => {
      item.classList.toggle('app-receipt-extra', index >= visibleCount)
    })
    list.classList.toggle(
      'app-receipt-collapsed',
      button.getAttribute('aria-expanded') === 'false'
    )
    button.hidden = visibleCount === items.length
  }
  let lastWidth
  new window.ResizeObserver(([entry]) => {
    if (entry.contentRect.width !== lastWidth) {
      lastWidth = entry.contentRect.width
      window.requestAnimationFrame(measure)
    }
  }).observe(list)
  measure()
  document.fonts.ready.then(measure)
}

export function initReceipt() {
  const receipt = document.querySelector('.app-receipt')
  if (receipt) {
    enhanceGoods(receipt)
    receipt
      .querySelectorAll('.app-receipt-references')
      .forEach(enhanceReferences)
    const printAction = receipt.querySelector('#receipt-print-action')
    printAction.querySelectorAll('button').forEach((button) => {
      button.addEventListener('click', () => window.print())
    })
    printAction.hidden = false
    receipt.querySelector('#receipt-print').hidden = true
  }
}
