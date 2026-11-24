import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'

import { displayErrors } from './errors.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('displays and clears the focused summary and shared inline field error', () => {
  const title = { textContent: 'Commodity details' }
  const container = new FakeElement()
  const createInput = () => {
    const classList = new Set()
    const group = {
      classList: {
        add: (value) => classList.add(value),
        remove: (value) => classList.delete(value)
      }
    }
    return Object.assign(new FakeElement(), { closest: () => group, classList })
  }
  const code = createInput()
  const weight = createInput()
  const inputs = [code, weight]
  const row = {
    contains: (element) => inputs.includes(element),
    after: vi.fn()
  }
  const elements = {
    '[data-commodity-fields-row]': row,
    '#commodityCode': code,
    '#weight': weight
  }
  const form = {
    querySelector: (selector) => elements[selector] ?? null,
    querySelectorAll: (selector) =>
      selector === '[data-inline-error]'
        ? row.after.mock.calls.map(([element]) => element)
        : selector.split(', ').map((id) => elements[id])
  }
  stubDocument((selector) => (selector === 'title' ? title : null))

  displayErrors(form, container, inputs, [
    { id: 'commodityCode', message: 'Select a commodity code' },
    { id: 'weight', message: 'Enter a valid weight in kilograms' },
    { id: 'save-commodity', message: 'Try again later' }
  ])

  const [summary] = container.children
  const list = summary.children[1].children[0]
  expect(title.textContent).toBe('Error: Commodity details')
  expect(summary.focus).toHaveBeenCalledOnce()
  expect(list.children.map((item) => item.children[0].href)).toEqual([
    '#commodityCode',
    '#weight',
    '#save-commodity'
  ])
  const [inline] = row.after.mock.lastCall
  expect(inline.textContent).toBe(
    'Select a commodity code | Enter a valid weight in kilograms'
  )
  expect(inline.id).toBe('commodityCode-error')
  for (const input of inputs) {
    expect(input.attributes.get('aria-invalid')).toBe('true')
    expect(input.attributes.get('aria-describedby')).toBe(inline.id)
    expect(input.classList.has('govuk-form-group--error')).toBe(true)
  }

  inline.remove = vi.fn()
  displayErrors(form, container, inputs, [])

  expect(inline.remove).toHaveBeenCalledOnce()
  expect(container.children).toEqual([])
  expect(title.textContent).toBe('Commodity details')
  for (const input of inputs) {
    expect(input.attributes.has('aria-invalid')).toBe(false)
    expect(input.attributes.has('aria-describedby')).toBe(false)
    expect(input.classList.has('govuk-form-group--error')).toBe(false)
  }
})
