import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'

import { displayErrors } from './errors.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('displays and clears the focused summary and individual inline field errors', () => {
  const title = { textContent: 'Commodity details' }
  const container = new FakeElement()
  const createInput = () => {
    const classList = new Set()
    const group = {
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
    [row, ...inputs.map((input) => input.closest())].flatMap((item) =>
      item.after.mock.calls.map(([element]) => element)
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
  expect(
    inputs.map((input) => {
      const id = input.attributes.get('aria-describedby')
      return [id, inlineErrors.find((inline) => inline.id === id)?.textContent]
    })
  ).toEqual(
    links
      .slice(0, inputs.length)
      .map((link) => [`${link.href.slice(1)}-error`, link.textContent])
  )
  expect(inlineErrors).toHaveLength(inputs.length)
  for (const input of inputs) {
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
