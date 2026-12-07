import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'

import { displayErrors } from './errors.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('displays inline errors after their field labels and clears them with the focused summary', () => {
  const title = { textContent: 'Commodity details' }
  const container = new FakeElement()
  const createInput = () => {
    const classList = new Set()
    const label = { after: vi.fn() }
    const group = {
      querySelector: (selector) => (selector === 'label' ? label : null),
      after: vi.fn(),
      classList: {
        add: (value) => classList.add(value),
        remove: (value) => classList.delete(value)
      }
    }
    return Object.assign(new FakeElement(), { closest: () => group, classList })
  }
  const code = createInput()
  const species = createInput()
  const weight = createInput()
  const inputs = [code, species, weight]
  const labels = inputs.map((input) => input.closest().querySelector('label'))
  const row = {
    contains: (element) => inputs.includes(element),
    after: vi.fn()
  }
  const elements = {
    '[data-commodity-fields-row]': row,
    '#commodityCode': code,
    '#species': species,
    '#weight': weight
  }
  const getInlineErrors = () =>
    labels.flatMap((label) =>
      label.after.mock.calls.map(([element]) => element)
    )
  const form = {
    querySelector: (selector) => elements[selector] ?? null,
    querySelectorAll: (selector) =>
      selector === '[data-inline-error]'
        ? getInlineErrors()
        : selector.split(', ').map((id) => elements[id])
  }
  stubDocument((selector) => (selector === 'title' ? title : null))

  displayErrors(form, container, inputs, [
    { id: 'commodityCode', message: 'Select a commodity code' },
    { id: 'species', message: 'Select a species' },
    { id: 'weight', message: 'Enter a valid weight in kilograms' },
    { id: 'save-commodity', message: 'Try again later' }
  ])

  const [summary] = container.children
  const list = summary.children[1].children[0]
  const links = list.children.map((item) => item.children[0])
  expect(title.textContent).toBe('Error: Commodity details')
  expect(summary.focus).toHaveBeenCalledOnce()
  expect(links.map((link) => link.href)).toEqual([
    '#commodityCode',
    '#species',
    '#weight',
    '#save-commodity'
  ])
  const inlineErrors = getInlineErrors()
  expect(inlineErrors).toHaveLength(inputs.length)
  expect(row.after).not.toHaveBeenCalled()
  for (const [index, input] of inputs.entries()) {
    const inline = inlineErrors[index]
    const link = links[index]
    expect(labels[index].after).toHaveBeenCalledExactlyOnceWith(inline)
    expect(input.closest().after).not.toHaveBeenCalled()
    expect(inline.id).toBe(`${link.href.slice(1)}-error`)
    expect(inline.textContent).toBe(link.textContent)
    expect(input.attributes.get('aria-describedby')).toBe(inline.id)
    expect(input.attributes.get('aria-invalid')).toBe('true')
    expect(input.classList.has('govuk-form-group--error')).toBe(true)
  }

  for (const inline of inlineErrors) {
    inline.remove = vi.fn()
  }
  displayErrors(form, container, inputs, [])

  for (const inline of inlineErrors) {
    expect(inline.remove).toHaveBeenCalledOnce()
  }
  expect(container.children).toEqual([])
  expect(title.textContent).toBe('Commodity details')
  for (const input of inputs) {
    expect(input.attributes.has('aria-invalid')).toBe(false)
    expect(input.attributes.has('aria-describedby')).toBe(false)
    expect(input.classList.has('govuk-form-group--error')).toBe(false)
  }
})
