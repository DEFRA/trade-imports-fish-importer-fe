import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'

import { initCommodityDetails } from './index.js'

const reference = [
  {
    code: '03025200',
    name: 'Haddock (fresh)',
    shortName: 'Haddock',
    species: [{ faoCode: 'HAD', commonName: 'Haddock' }]
  },
  {
    code: '03025110',
    name: 'Cod (fresh)',
    shortName: 'Cod',
    species: [{ faoCode: 'COD', commonName: 'Cod' }]
  }
]
const savedCod = {
  commodityCode: '03025110',
  species: [{ speciesCode: 'COD', commonName: 'Cod', netWeightKg: 5 }]
}

function createForm(saved = []) {
  const elements = {
    '#commodityCode': new FakeElement(),
    '#species': new FakeElement(),
    '#weight': new FakeElement(),
    '#commodity-options': new FakeElement(),
    '#species-options': new FakeElement(),
    '[data-rows]': new FakeElement(),
    '[data-commodity-summary]': new FakeElement(),
    '[data-errors]': new FakeElement(),
    '[data-commodities]': new FakeElement(),
    '.app-commodity-dropdown__toggle': new FakeElement(),
    '[data-add-commodity]': new FakeElement()
  }
  elements['#species'].querySelector = () => null
  const form = Object.assign(new EventTarget(), {
    action: '/notification/commodity-details',
    dataset: {
      reference: JSON.stringify(reference),
      saved: JSON.stringify(saved)
    },
    querySelector: (selector) => elements[selector] ?? null,
    querySelectorAll: () => []
  })
  stubDocument((selector) =>
    selector === '[data-commodity-form]' ? form : null
  )
  initCommodityDetails()
  return { form, elements }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('restores saved rows and renders a new row after choosing a commodity and species', () => {
  const { elements } = createForm([savedCod])
  const code = elements['#commodityCode']
  const species = elements['#species']
  const weight = elements['#weight']
  const table = elements['[data-rows]']
  const summary = elements['[data-commodity-summary]']
  const rowValues = () =>
    table.children.map((row) =>
      row.children.slice(0, 3).map((cell) => cell.textContent)
    )
  expect(summary.hidden).toBe(false)
  expect(rowValues()).toEqual([['03025110', 'Cod', '5']])

  code.trigger('focus')
  const commodityOptions = elements['#commodity-options'].children
  expect(
    commodityOptions.map((option) => option.children[0].textContent)
  ).toEqual(['03025110', '03025200'])
  expect(
    commodityOptions[1].trigger('mousedown').preventDefault
  ).toHaveBeenCalledOnce()
  commodityOptions[1].trigger('click')
  species.trigger('keydown', { key: 'ArrowDown' })
  species.trigger('keydown', { key: 'Enter' })
  weight.value = '2.5'
  elements['[data-add-commodity]'].trigger('click')

  expect(rowValues()).toEqual([
    ['03025110', 'Cod', '5'],
    ['03025200', 'Haddock', '2.5']
  ])
  expect([code.value, species.value, weight.value]).toEqual(['', '', ''])

  table.querySelectorAll('.app-remove-commodity')[0].trigger('click')
  const [remove] = table.querySelectorAll('.app-remove-commodity')
  expect(remove.attributes.get('aria-label')).toBe('Remove Haddock, 03025200')
  expect(remove.focus).toHaveBeenCalledOnce()
  remove.trigger('click')
  expect(summary.hidden).toBe(true)
  expect(code.focus).toHaveBeenCalledOnce()
})

test('prevents duplicate saves and navigates to upload documents even if it returns 404', async () => {
  const { form, elements } = createForm([savedCod])
  const assign = vi.fn()
  vi.stubGlobal('window', { location: { assign } })
  const formData = new FormData()
  vi.stubGlobal('FormData', function () {
    formData.set('commodities', elements['[data-commodities]'].value)
    return formData
  })
  const { promise, resolve } = Promise.withResolvers()
  const saveRequest = vi.fn().mockReturnValue(promise)
  vi.stubGlobal('fetch', saveRequest)

  form.dispatchEvent(new Event('submit', { cancelable: true }))
  expect(saveRequest).toHaveBeenCalledOnce()
  expect(
    JSON.parse(saveRequest.mock.lastCall[1].body.get('commodities'))
  ).toEqual([{ ...savedCod, totalNetWeightKg: 5 }])

  const duplicate = new Event('submit', { cancelable: true })
  form.dispatchEvent(duplicate)

  resolve({
    redirected: true,
    url: '/notification/upload-documents',
    status: 404,
    ok: false
  })
  await vi.waitFor(() =>
    expect(assign).toHaveBeenCalledExactlyOnceWith(
      '/notification/upload-documents'
    )
  )
  expect(duplicate.defaultPrevented).toBe(true)
  expect(saveRequest).toHaveBeenCalledOnce()
})

function submitSavedRows(response) {
  const { form, elements } = createForm([savedCod])
  const formData = new FormData()
  vi.stubGlobal('FormData', function () {
    return formData
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
  const assign = vi.fn()
  vi.stubGlobal('window', { location: { assign } })
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  return { elements, assign }
}

function textOf(element) {
  return [element.textContent ?? '', ...element.children.map(textOf)].join('')
}

test('navigates to the next page returned by a successful save', async () => {
  const { assign } = submitSavedRows(
    Response.json({
      success: true,
      redirectUrl: '/notification/review-extracted-information'
    })
  )

  await vi.waitFor(() =>
    expect(assign).toHaveBeenCalledExactlyOnceWith(
      '/notification/review-extracted-information'
    )
  )
})

test('stays on the page and clears rows when a successful save has no next page', async () => {
  const { elements, assign } = submitSavedRows(Response.json({ success: true }))

  await vi.waitFor(() =>
    expect(elements['[data-commodity-summary]'].hidden).toBe(true)
  )
  expect(assign).not.toHaveBeenCalled()
})

test('shows the error summary without navigating when the save fails', async () => {
  const { elements, assign } = submitSavedRows(
    Response.json({ message: 'This draft could not be found' }, { status: 409 })
  )

  await vi.waitFor(() =>
    expect(textOf(elements['[data-errors]'])).toContain(
      'This draft could not be found'
    )
  )
  expect(assign).not.toHaveBeenCalled()
  expect(elements['[data-commodity-summary]'].hidden).toBe(false)
})
test('keeps entered rows and focuses the error summary after a failed save', async () => {
  const { form, elements } = createForm([savedCod])
  const errorContainer = elements['[data-errors]']
  const formData = new FormData()
  vi.stubGlobal('FormData', function () {
    return formData
  })
  const saveRequest = vi
    .fn()
    .mockResolvedValue(
      Response.json(
        { message: 'Check the commodity details and try again.' },
        { status: 400 }
      )
    )
  vi.stubGlobal('fetch', saveRequest)
  const assign = vi.fn()
  vi.stubGlobal('window', { location: { assign } })

  form.dispatchEvent(new Event('submit', { cancelable: true }))

  await vi.waitFor(() =>
    expect(errorContainer.children[0]?.focus).toHaveBeenCalledOnce()
  )
  expect(saveRequest).toHaveBeenCalledOnce()
  expect(elements['[data-rows]'].children).toHaveLength(1)
  expect(assign).not.toHaveBeenCalled()
})

test('does nothing on pages without the commodity details form', () => {
  stubDocument()

  expect(() => initCommodityDetails()).not.toThrow()
})

test('shows an error without saving when continuing with no commodities added', () => {
  const { form, elements } = createForm()
  const saveRequest = vi.fn()
  vi.stubGlobal('fetch', saveRequest)

  const event = new Event('submit', { cancelable: true })
  form.dispatchEvent(event)

  expect(event.defaultPrevented).toBe(true)
  expect(saveRequest).not.toHaveBeenCalled()
  const [summary] = elements['[data-errors]'].children
  expect(textOf(summary)).toContain(
    'Add at least one commodity before continuing.'
  )
  expect(summary.focus).toHaveBeenCalledOnce()
  expect(elements['[data-commodities]'].value).toBe('')
})

test('shows a save failure and allows another attempt when the request cannot be sent', async () => {
  const { form, elements } = createForm([savedCod])
  const formData = new FormData()
  vi.stubGlobal('FormData', function () {
    return formData
  })
  const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
  const saveRequest = vi.fn().mockRejectedValue(new TypeError('offline'))
  vi.stubGlobal('fetch', saveRequest)

  form.dispatchEvent(new Event('submit', { cancelable: true }))

  await vi.waitFor(() =>
    expect(textOf(elements['[data-errors]'])).toContain(
      'We could not confirm that your commodity details were saved. Try again later.'
    )
  )
  expect(elements['[data-rows]'].children).toHaveLength(1)

  form.dispatchEvent(new Event('submit', { cancelable: true }))
  expect(saveRequest).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(logError).toHaveBeenCalledTimes(2))
})

test('shows errors and keeps the entered weight when adding an incomplete commodity', () => {
  const { elements } = createForm()
  elements['#weight'].value = 'heavy'

  elements['[data-add-commodity]'].trigger('click')

  const [summary] = elements['[data-errors]'].children
  const links = summary.children[1].children[0].children.map(
    (item) => item.children[0]
  )
  expect(links.map((link) => [link.href, link.textContent])).toEqual([
    ['#commodityCode', 'Select a commodity code'],
    ['#species', 'Select a species'],
    ['#weight', 'Enter a valid weight in kilograms']
  ])
  expect(summary.focus).toHaveBeenCalledOnce()
  expect(elements['#weight'].value).toBe('heavy')
  expect(elements['[data-rows]'].children).toEqual([])
  expect(elements['[data-commodity-summary]'].hidden).toBe(true)
})
