import { FakeElement } from '#/test-helpers/commodity-details-dom.js'

import { closeOptions, highlightOption } from './dom.js'

test('marks only the active option and clears the active descendant when closed', () => {
  const input = new FakeElement()
  const options = new FakeElement()
  options.hidden = false
  input.setAttribute('aria-expanded', 'true')

  const first = new FakeElement()
  first.setAttribute('role', 'option')
  first.setAttribute('aria-selected', 'true')
  const second = new FakeElement()
  second.id = 'option-1'
  second.setAttribute('role', 'option')
  options.append(first, second)

  highlightOption(input, options, 1)

  expect(first.attributes.get('aria-selected')).toBe('false')
  expect(second.attributes.get('aria-selected')).toBe('true')
  expect(input.attributes.get('aria-activedescendant')).toBe('option-1')
  expect(second.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })

  closeOptions(input, options)

  expect(options.hidden).toBe(true)
  expect(input.attributes.get('aria-expanded')).toBe('false')
  expect(input.attributes.has('aria-activedescendant')).toBe(false)
})
