import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'

import { initCommodityPicker } from './commodity-picker.js'

const commodities = [
  { code: '03025110', name: 'Cod (fresh or chilled)' },
  { code: '03025200', name: 'Haddock "fresh"' }
]

function createPicker() {
  stubDocument()
  const input = new FakeElement()
  const options = new FakeElement()
  const toggle = new FakeElement()
  const onChange = vi.fn()
  initCommodityPicker({ input, options, toggle }, commodities, onChange)
  return { input, options, onChange, toggle }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('filters by short name without selecting until an option is chosen', () => {
  const { input, options, onChange } = createPicker()
  input.value = '  DOcK '
  input.trigger('input')

  expect(onChange.mock.calls).toEqual([[undefined]])
  expect(options.children).toHaveLength(1)
  const [option] = options.children
  expect(option.children.map((child) => child.textContent)).toEqual([
    '03025200',
    'Haddock'
  ])
  expect(option.trigger('mousedown').preventDefault).toHaveBeenCalledOnce()
  expect(input.value).toBe('03025200')
  expect(onChange).toHaveBeenLastCalledWith(commodities[1])
  expect(options.hidden).toBe(true)

  input.value = 'fresh'
  input.trigger('input')
  expect(onChange).toHaveBeenLastCalledWith(undefined)
  expect(options.children[0].textContent).toBe('No results found')
})

test('finds codes by substring and supports closing and selecting by keyboard', () => {
  const { input, options, onChange, toggle } = createPicker()
  input.value = '3025'
  toggle.trigger('click')
  expect(options.hidden).toBe(false)

  input.trigger('keydown', { key: 'ArrowDown' })
  input.trigger('keydown', { key: 'ArrowDown' })
  expect(input.attributes.get('aria-activedescendant')).toBe(
    'commodity-option-1'
  )

  input.trigger('keydown', { key: 'Escape' })
  expect(options.hidden).toBe(true)
  expect(onChange).not.toHaveBeenCalled()

  input.trigger('keydown', { key: 'ArrowDown' })
  expect(
    input.trigger('keydown', { key: 'Enter' }).preventDefault
  ).toHaveBeenCalledOnce()
  expect(onChange).toHaveBeenCalledWith(commodities[0])
  expect(input.value).toBe('03025110')
})
