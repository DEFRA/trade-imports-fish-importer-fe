import { submitCommodityForm } from './submit.js'

function createForm(fields = {}) {
  const enabled = { disabled: false }
  const disabled = { disabled: true }
  const form = {
    action: '/notification/commodity-details',
    querySelectorAll: () => [enabled, disabled]
  }
  const data = new FormData()
  data.set('crumb', 'csrf-token')
  data.set('journeyId', 'draft-id')
  data.set('commodities', '[{"commodityCode":"03025110"}]')
  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value)
  }
  vi.stubGlobal('FormData', function () {
    expect(enabled.disabled).toBe(false)
    return data
  })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  return { form, fetch, enabled, disabled }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('posts the URL-encoded form and restores controls after redirecting', async () => {
  const { form, fetch, enabled, disabled } = createForm()
  const { promise, resolve } = Promise.withResolvers()
  fetch.mockReturnValue(promise)

  const submission = submitCommodityForm(form)
  expect(fetch).toHaveBeenCalledWith(form.action, {
    method: 'POST',
    headers: { accept: 'application/json' },
    body: expect.any(URLSearchParams)
  })
  expect(Object.fromEntries(fetch.mock.lastCall[1].body)).toEqual({
    crumb: 'csrf-token',
    journeyId: 'draft-id',
    commodities: '[{"commodityCode":"03025110"}]'
  })
  expect(enabled.disabled).toBe(true)
  expect(disabled.disabled).toBe(true)

  resolve({ redirected: true, url: '/notification/upload-documents' })
  await expect(submission).resolves.toEqual({
    redirectUrl: '/notification/upload-documents'
  })
  expect(enabled.disabled).toBe(false)
  expect(disabled.disabled).toBe(true)
})

test('returns the next page URL from a successful save', async () => {
  const { form, fetch } = createForm()
  fetch.mockResolvedValue(
    Response.json({
      success: true,
      redirectUrl: '/notification/review-extracted-information'
    })
  )

  await expect(submitCommodityForm(form)).resolves.toEqual({
    redirectUrl: '/notification/review-extracted-information'
  })
})

test('posts the review return fields and returns the review page URL', async () => {
  const { form, fetch } = createForm({ from: 'review', reviewPage: '2' })
  fetch.mockResolvedValue(
    Response.json({
      success: true,
      redirectUrl: '/notification/review-extracted-information?page=2'
    })
  )

  await expect(submitCommodityForm(form)).resolves.toEqual({
    redirectUrl: '/notification/review-extracted-information?page=2'
  })
  expect(Object.fromEntries(fetch.mock.lastCall[1].body)).toMatchObject({
    from: 'review',
    reviewPage: '2'
  })
})

test('returns a redirect without reading the response as JSON', async () => {
  const { form, fetch } = createForm()
  const response = { redirected: true, url: '/next', json: vi.fn() }
  fetch.mockResolvedValue(response)

  await expect(submitCommodityForm(form)).resolves.toEqual({
    redirectUrl: '/next'
  })
  expect(response.json).not.toHaveBeenCalled()
})

test('an expired session starts sign-in without replaying the commodity save', async () => {
  const { form, fetch, enabled } = createForm()
  fetch.mockResolvedValue(
    new Response('<h1>Unauthorized</h1>', { status: 401 })
  )

  await expect(submitCommodityForm(form)).resolves.toEqual({
    redirectUrl: '/auth/sign-in'
  })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(enabled.disabled).toBe(false)
})

test.each([
  ['This draft could not be found', 'This draft could not be found'],
  [
    undefined,
    'We could not confirm that your commodity details were saved. Try again later.'
  ]
])(
  'returns a save error for a JSON failure with message %s',
  async (message, expected) => {
    const { form, fetch } = createForm()
    fetch.mockResolvedValue(Response.json({ message }, { status: 409 }))

    await expect(submitCommodityForm(form)).resolves.toEqual({
      error: { id: 'save-commodity', message: expected }
    })
  }
)

test('restores the original disabled states when the request fails', async () => {
  const { form, fetch, enabled, disabled } = createForm()
  const error = new Error('Connection lost')
  fetch.mockRejectedValue(error)

  await expect(submitCommodityForm(form)).rejects.toBe(error)
  expect(enabled.disabled).toBe(false)
  expect(disabled.disabled).toBe(true)
})
