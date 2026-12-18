import { FakeElement } from '#/test-helpers/commodity-details-dom.js'
import { initReceipt } from './receipt.js'

class ReceiptElement extends FakeElement {
  hidden = false
  classes = new Set()
  classList = {
    remove: (name) => this.classes.delete(name),
    toggle: (name, enabled) =>
      enabled ? this.classes.add(name) : this.classes.delete(name)
  }

  getAttribute(name) {
    return this.attributes.get(name)
  }
}

function openReceipt({
  tops = [0, 20, 20],
  observe = true,
  fontsReady = Promise.resolve()
} = {}) {
  const list = new ReceiptElement()
  list.id = 'catch-certificate-references'
  list.setAttribute('aria-label', 'Catch Certificate references')
  list.after = (button) => {
    list.button = button
  }
  for (const [index, top] of tops.entries()) {
    const item = new ReceiptElement()
    const separator = index === tops.length - 1 ? null : new ReceiptElement()
    item.querySelector = (selector) =>
      selector === '.app-receipt-reference-separator' ? separator : null
    item.getBoundingClientRect = () => ({
      top: separator?.hidden ? item.topWithoutComma : item.top
    })
    item.top = top
    item.topWithoutComma = top
    list.append(item)
  }

  const actions = new FakeElement()
  const save = new ReceiptElement()
  const print = new ReceiptElement()
  actions.querySelectorAll = (selector) =>
    selector === 'button' ? [save, print] : []
  const instructions = new ReceiptElement()
  const elements = {
    '#receipt-print-action': actions,
    '#receipt-print': instructions
  }
  const receipt = {
    querySelectorAll: (selector) =>
      selector === '.app-receipt-references' ? [list] : [],
    querySelector: (selector) => elements[selector]
  }
  vi.stubGlobal('document', {
    querySelector: (selector) => (selector === '.app-receipt' ? receipt : null),
    createElement: () => new ReceiptElement(),
    fonts: { ready: fontsReady }
  })
  let resize
  class ResizeObserver {
    constructor(callback) {
      this.callback = callback
    }

    observe(target) {
      resize = (width) => this.callback([{ target, contentRect: { width } }])
    }
  }
  vi.stubGlobal('window', {
    ResizeObserver: observe ? ResizeObserver : undefined,
    requestAnimationFrame: (callback) => callback(),
    print: vi.fn()
  })
  initReceipt()
  return { list, resize, actions, instructions, save, print }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('reports a font loading failure and keeps the disclosure usable', async () => {
  const error = new Error('Fonts unavailable')
  const report = vi.spyOn(console, 'error').mockReturnValue(undefined)
  const { list } = openReceipt({ fontsReady: Promise.reject(error) })

  await vi.waitFor(() =>
    expect(report).toHaveBeenCalledWith(expect.any(String), error)
  )
  list.button.trigger('click')
  expect(list.button.textContent).toBe('Show less')
})

test('only overflowing references are collapsed and the disclosure toggles the named list', () => {
  const { list } = openReceipt()
  const { button } = list
  expect(button.getAttribute('aria-controls')).toBe(list.id)
  expect(button.getAttribute('aria-label')).toBe(
    'Show more Catch Certificate references'
  )
  expect(
    list.children.map((item) => item.classes.has('app-receipt-extra'))
  ).toEqual([false, true, true])
  button.trigger('click')
  expect(button.getAttribute('aria-expanded')).toBe('true')
  expect(button.textContent).toBe('Show less')
  expect(list.classes.has('app-receipt-collapsed')).toBe(false)
  button.trigger('click')
  expect(button.getAttribute('aria-expanded')).toBe('false')
  expect(list.classes.has('app-receipt-collapsed')).toBe(true)
})

test('resizing keeps a reference that fits without its trailing comma and hides an unnecessary disclosure', () => {
  const { list, resize } = openReceipt()
  const [, second, third] = list.children
  second.topWithoutComma = 0
  resize(300)
  expect(second.classes.has('app-receipt-extra')).toBe(false)
  expect(third.classes.has('app-receipt-extra')).toBe(true)
  expect(list.button.hidden).toBe(false)
  second.top = 0
  third.top = 0
  resize(600)
  expect(list.button.hidden).toBe(true)
  expect(third.classes.has('app-receipt-extra')).toBe(false)
})

test.each([{ tops: [0] }, { observe: false }])(
  'leaves all references visible without a disclosure for %j',
  (options) => {
    const { list } = openReceipt(options)
    expect(list.button).toBeUndefined()
    expect(list.classes.has('app-receipt-collapsed')).toBe(false)
  }
)

test('Save and print this page replace the instructions and open the print dialog', () => {
  const { actions, instructions, save, print } = openReceipt()
  expect(instructions.hidden).toBe(true)
  expect(actions.hidden).toBe(false)
  save.trigger('click')
  expect(window.print).toHaveBeenCalledTimes(1)
  print.trigger('click')
  expect(window.print).toHaveBeenCalledTimes(2)
})
