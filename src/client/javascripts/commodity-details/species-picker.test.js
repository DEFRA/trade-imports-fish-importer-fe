import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'

import { initSpeciesPicker } from './species-picker.js'

const species = [
  { commonName: 'Cod', faoCode: 'COD' },
  { commonName: 'Haddock', faoCode: 'HAD' },
  { commonName: 'Hake', faoCode: 'HKE' }
]

function createPicker(getSpecies = () => species) {
  stubDocument()
  const input = new FakeElement()
  const options = new FakeElement()
  const label = new FakeElement()
  input.querySelector = () => label
  const reset = initSpeciesPicker(input, options, getSpecies)
  return { input, options, label, reset }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('opens on ArrowDown and selects an option by clicking', () => {
  const { input, options, label } = createPicker()

  expect(
    input.trigger('keydown', { key: 'ArrowDown' }).preventDefault
  ).toHaveBeenCalledOnce()
  expect(options.hidden).toBe(false)
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-0')
  options.children[0].trigger('click')
  expect(input.value).toBe('COD')
  expect(label.textContent).toBe('Cod')
  expect(options.hidden).toBe(true)
})

test('opens on Space and selects the item highlighted by End on Enter', () => {
  const { input, options } = createPicker()

  input.trigger('keydown', { key: ' ' })
  expect(options.hidden).toBe(false)
  input.trigger('keydown', { key: 'End' })
  expect(input.value).toBe('')
  expect(
    input.trigger('keydown', { key: 'Enter' }).preventDefault
  ).toHaveBeenCalledOnce()
  expect(input.value).toBe('HKE')
  expect(options.hidden).toBe(true)
})

test('starts a new prefix after one second and selects the highlight on blur', () => {
  const { input, options } = createPicker()
  const now = vi.spyOn(Date, 'now').mockReturnValue(2000)

  input.trigger('keydown', { key: 'H' })
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-1')
  now.mockReturnValue(2500)
  input.trigger('keydown', { key: 'a' })
  input.trigger('keydown', { key: 'k' })
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-2')

  now.mockReturnValue(3600)
  input.trigger('keydown', { key: 'c' })
  input.trigger('blur')
  expect(input.value).toBe('COD')
  expect(options.hidden).toBe(true)
})

test('clears the selection and options when the commodity is reset', () => {
  const getSpecies = vi.fn().mockReturnValue(species)
  const { input, options, label, reset } = createPicker(getSpecies)
  input.trigger('click')
  options.children[1].trigger('click')
  expect(input.value).toBe('HAD')

  getSpecies.mockReturnValue(undefined)
  reset()
  expect(input.value).toBe('')
  expect(label.textContent).toBe('')
  expect(options.children).toEqual([])

  input.trigger('click')
  expect(options.children[0].textContent).toBe('Select a commodity first')
})

test.each([
  [undefined, 'Select a commodity first'],
  [[], 'No species available for this commodity']
])(
  'shows the appropriate empty message on click and keyboard',
  (items, message) => {
    const { input, options } = createPicker(() => items)

    input.trigger('click')
    expect(options.children[0].textContent).toBe(message)
    input.trigger('click')
    input.trigger('keydown', { key: 'ArrowDown' })
    expect(options.children[0].textContent).toBe(message)
  }
)

test('starts a new type-ahead search when the commodity is reset', () => {
  const getSpecies = vi.fn().mockReturnValue([species[1]])
  const { input, reset } = createPicker(getSpecies)
  const now = vi.spyOn(Date, 'now').mockReturnValue(2000)

  input.trigger('keydown', { key: 'h' })
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-0')

  reset()
  getSpecies.mockReturnValue([species[0]])
  now.mockReturnValue(2500)

  input.trigger('keydown', { key: 'c' })

  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-0')
})

test('keeps focus on the species button when an option is pressed', () => {
  const { input, options } = createPicker()
  input.trigger('click')

  expect(
    options.children[0].trigger('mousedown').preventDefault
  ).toHaveBeenCalledOnce()
})

test('moves the highlight with ArrowUp and Home', () => {
  const { input, options } = createPicker()

  input.trigger('keydown', { key: 'ArrowUp' })
  expect(options.hidden).toBe(false)
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-2')

  input.trigger('keydown', { key: 'ArrowUp' })
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-1')

  input.trigger('keydown', { key: 'Home' })
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-0')
  input.trigger('keydown', { key: 'ArrowUp' })
  expect(input.attributes.get('aria-activedescendant')).toBe('species-option-0')
  expect(options.children[0].attributes.get('aria-selected')).toBe('true')
})

test('closes on Escape without selecting the highlighted species', () => {
  const { input, options } = createPicker()
  input.trigger('keydown', { key: 'ArrowDown' })

  input.trigger('keydown', { key: 'Escape' })
  expect(options.hidden).toBe(true)
  expect(input.attributes.get('aria-expanded')).toBe('false')

  input.trigger('blur')
  expect(input.value).toBe('')
})

test('closes on Enter without selecting when nothing is highlighted', () => {
  const { input, options } = createPicker()
  input.trigger('click')

  expect(
    input.trigger('keydown', { key: 'Enter' }).preventDefault
  ).toHaveBeenCalledOnce()
  expect(options.hidden).toBe(true)
  expect(input.value).toBe('')
})

test('selects the highlighted species when focus moves away with Tab', () => {
  const { input, options } = createPicker()
  input.trigger('keydown', { key: 'ArrowDown' })

  const tab = input.trigger('keydown', { key: 'Tab' })
  expect(tab.preventDefault).not.toHaveBeenCalled()
  expect(options.hidden).toBe(false)

  input.trigger('blur')
  expect(input.value).toBe('COD')
  expect(options.hidden).toBe(true)
})

test('closes without selecting when focus leaves with nothing highlighted', () => {
  const { input, options } = createPicker()
  input.trigger('click')

  input.trigger('blur')

  expect(options.hidden).toBe(true)
  expect(input.value).toBe('')
})

test.each([
  ['no commodity is selected', undefined],
  ['no species starts with the letter', species]
])('ignores type-ahead when %s', (_, items) => {
  const { input, options } = createPicker(() => items)

  input.trigger('keydown', { key: 'z' })

  expect(options.hidden).toBe(true)
  expect(input.attributes.has('aria-activedescendant')).toBe(false)
})
