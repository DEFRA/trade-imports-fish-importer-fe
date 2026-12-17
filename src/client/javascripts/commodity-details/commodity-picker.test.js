import { readFileSync } from 'node:fs'

import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'

import { initCommodityPicker } from './commodity-picker.js'

const seededCommodities = JSON.parse(
  readFileSync(
    new URL(
      '../../../server/services/reference-data/commodities.json',
      import.meta.url
    ),
    'utf8'
  )
)
const seededShortNames = {
  '03043900': 'Fresh or chilled fillets of carp, eels and snakeheads',
  '03046900': 'Frozen fillets of carp, eels and snakeheads',
  '03024100': 'Fresh or chilled herring',
  '03021400': 'Fresh or chilled Atlantic salmon and Danube salmon',
  '03024330': 'Fresh or chilled sardines and sardinella'
}
const pickerSeededCommodities = seededCommodities
  .filter(({ code }) => Object.hasOwn(seededShortNames, code))
  .map((commodity) => ({
    ...commodity,
    shortName: seededShortNames[commodity.code]
  }))
const commodities = [
  { code: '03025110', name: 'Cod (fresh or chilled)', shortName: 'Cod' },
  { code: '03025200', name: 'Haddock "fresh"', shortName: 'Haddock' }
]

function createPicker(items = commodities) {
  stubDocument()
  const input = new FakeElement()
  const options = new FakeElement()
  const toggle = new FakeElement()
  const onChange = vi.fn()
  initCommodityPicker({ input, options, toggle }, items, onChange)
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
  expect(onChange).toHaveBeenLastCalledWith(undefined)
  option.trigger('click')
  expect(input.value).toBe('03025200')
  expect(onChange).toHaveBeenLastCalledWith(commodities[1])
  expect(options.hidden).toBe(true)

  input.value = 'fresh'
  input.trigger('input')
  expect(onChange).toHaveBeenLastCalledWith(undefined)
  expect(options.children[0].textContent).toBe('No results found')
})

test('selects a commodity on click without preceding mouse events', () => {
  const { input, options, onChange } = createPicker()
  input.value = '03025200'
  input.trigger('input')

  options.children[0].trigger('click')

  expect(input.value).toBe('03025200')
  expect(onChange).toHaveBeenLastCalledWith(commodities[1])
  expect(options.hidden).toBe(true)
})

test('keeps common product names searchable around scientific names', () => {
  const eelCommodities = pickerSeededCommodities.filter(({ code }) =>
    ['03043900', '03046900'].includes(code)
  )
  const { input, options } = createPicker(eelCommodities)
  input.value = 'eels'
  input.trigger('input')

  expect(options.children).toHaveLength(2)
  expect(
    options.children.map((option) => option.children[1].textContent)
  ).toEqual([
    'Fresh or chilled fillets of carp, eels and snakeheads',
    'Frozen fillets of carp, eels and snakeheads'
  ])
})

test.each([
  ['03024100', 'herring', 'Fresh or chilled herring'],
  [
    '03021400',
    'Danube salmon',
    'Fresh or chilled Atlantic salmon and Danube salmon'
  ],
  ['03024330', 'sardinella', 'Fresh or chilled sardines and sardinella']
])(
  'searches %s product names after removing scientific names',
  (code, query, expectedName) => {
    const commodity = pickerSeededCommodities.filter(
      (item) => item.code === code
    )
    const { input, options } = createPicker(commodity)
    input.value = query
    input.trigger('input')

    expect(
      options.children.map((option) => option.children[1].textContent)
    ).toEqual([expectedName])
  }
)

test.each([
  ['removed', 1],
  ['reused', 0]
])(
  'clears the active descendant when its ID is %s by filtering',
  (_, index) => {
    const { input, options } = createPicker()
    input.value = '03025'
    input.trigger('input')
    for (let step = 0; step <= index; step++) {
      input.trigger('keydown', { key: 'ArrowDown' })
    }
    expect(input.attributes.get('aria-activedescendant')).toBe(
      options.children[index].id
    )

    input.value = 'Haddock'
    input.trigger('input')

    expect(options.children).toHaveLength(1)
    expect(input.attributes.has('aria-activedescendant')).toBe(false)

    input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes.get('aria-activedescendant')).toBe(
      options.children[0].id
    )
  }
)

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

test('clears the active option after selecting with Enter', () => {
  const { input, options, onChange } = createPicker()
  input.trigger('focus')
  input.trigger('keydown', { key: 'ArrowDown' })
  input.trigger('keydown', { key: 'Enter' })

  expect(options.hidden).toBe(true)
  expect(onChange).toHaveBeenCalledOnce()
  expect(
    input.trigger('keydown', { key: 'Enter' }).preventDefault
  ).not.toHaveBeenCalled()
  expect(onChange).toHaveBeenCalledOnce()

  input.trigger('keydown', { key: 'ArrowDown' })
  expect(input.attributes.get('aria-activedescendant')).toBe(
    'commodity-option-0'
  )
})

test('keeps focus in the input when the toggle is pressed and closes the open list when clicked', () => {
  const { input, options, toggle } = createPicker()

  expect(toggle.trigger('mousedown').preventDefault).toHaveBeenCalledOnce()
  toggle.trigger('click')
  expect(options.hidden).toBe(false)
  expect(input.attributes.get('aria-expanded')).toBe('true')

  toggle.trigger('click')
  expect(input.focus).toHaveBeenCalledTimes(2)
  expect(options.hidden).toBe(true)
  expect(input.attributes.get('aria-expanded')).toBe('false')
})

test('shows the matches once when the toggle moves focus into the input', () => {
  const { input, options, toggle } = createPicker()
  input.focus = vi.fn(() => input.trigger('focus'))
  input.value = 'cod'

  toggle.trigger('click')

  expect(options.hidden).toBe(false)
  expect(options.children.map((option) => option.title)).toEqual([
    '03025110 Cod'
  ])
})

test('moves the highlight back up with ArrowUp without going past the first option', () => {
  const { input, options } = createPicker()
  input.trigger('focus')
  input.trigger('keydown', { key: 'ArrowDown' })
  input.trigger('keydown', { key: 'ArrowDown' })

  input.trigger('keydown', { key: 'ArrowUp' })
  expect(input.attributes.get('aria-activedescendant')).toBe(
    'commodity-option-0'
  )
  expect(options.children[0].attributes.get('aria-selected')).toBe('true')
  expect(options.children[1].attributes.get('aria-selected')).toBe('false')

  input.trigger('keydown', { key: 'ArrowUp' })
  expect(input.attributes.get('aria-activedescendant')).toBe(
    'commodity-option-0'
  )
})

test('does not highlight anything when arrowing through a list with no results', () => {
  const { input, options, onChange } = createPicker()
  input.value = 'plaice'
  input.trigger('input')
  input.trigger('keydown', { key: 'Escape' })

  expect(
    input.trigger('keydown', { key: 'ArrowDown' }).preventDefault
  ).toHaveBeenCalledOnce()
  expect(options.hidden).toBe(false)
  expect(options.children[0].textContent).toBe('No results found')
  expect(input.attributes.has('aria-activedescendant')).toBe(false)

  input.trigger('keydown', { key: 'Enter' })
  expect(onChange).toHaveBeenLastCalledWith(undefined)
  expect(input.value).toBe('plaice')
})

test('closes the list without selecting when focus leaves the input', () => {
  const { input, options, onChange } = createPicker()
  input.trigger('focus')
  input.trigger('keydown', { key: 'ArrowDown' })

  input.trigger('blur')

  expect(options.hidden).toBe(true)
  expect(input.attributes.get('aria-expanded')).toBe('false')
  expect(input.attributes.has('aria-activedescendant')).toBe(false)
  expect(onChange).not.toHaveBeenCalled()

  input.trigger('focus')
  input.trigger('keydown', { key: 'ArrowDown' })
  expect(input.attributes.get('aria-activedescendant')).toBe(
    'commodity-option-0'
  )
})
