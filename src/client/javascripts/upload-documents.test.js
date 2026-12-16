import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'
import { initUploadDocuments } from './upload-documents.js'

function setup({ canSubmit = true } = {}) {
  const form = canSubmit ? { requestSubmit: vi.fn() } : {}
  const input = Object.assign(new EventTarget(), {
    files: [],
    disabled: false,
    form
  })
  const startedAtField = { value: '' }
  const submitButton = new FakeElement()
  submitButton.hidden = false
  const progress = new FakeElement()
  const rows = new FakeElement()
  const table = { hidden: true, tBodies: [rows], querySelectorAll: () => [] }
  const upload = { querySelector: () => input }
  const template = {
    content: {
      cloneNode() {
        const name = {}
        const date = {}
        return {
          name,
          date,
          querySelector: (selector) =>
            ({ th: name, '[data-upload-date]': date })[selector]
        }
      }
    }
  }
  const continueForm = new FakeElement()
  continueForm.dataset.uploadWaitMessage =
    'Wait for all files to finish uploading before continuing'
  const previousInline = { remove: vi.fn() }
  const errors = new FakeElement()
  const heading = Object.assign(new FakeElement(), {
    after: vi.fn((element) => {
      element.remove = vi.fn()
      elements['#supporting-documents-error'] = element
    })
  })
  const elements = {
    '[data-module="govuk-file-upload"]': upload,
    '[data-upload-wait-message]': continueForm,
    '#supporting-documents-error': previousInline,
    '#upload-errors': errors,
    '#supporting-documents': heading,
    '[data-upload-submit]': submitButton,
    '[data-upload-started-at]': startedAtField,
    '[data-upload-progress]': progress,
    '[data-upload-table]': table,
    '[data-upload-preview]': template
  }
  stubDocument((selector) => elements[selector])
  document.querySelectorAll = () => []
  document.title = 'Supporting documents'
  initUploadDocuments()

  return {
    form,
    continueForm,
    errors,
    heading,
    previousInline,
    input,
    startedAtField,
    submitButton,
    progress,
    table,
    select(...files) {
      input.files = files
      input.dispatchEvent(new Event('change'))
    },
    displayedRows: () =>
      rows.children.map(({ name, date }) => [
        name.textContent,
        date.textContent
      ])
  }
}

function fileCell(fileKey, name, fileStatus) {
  return { textContent: name, dataset: { fileKey, fileStatus } }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('hides the separate Upload button when files upload on selection', () => {
  expect(setup().submitButton.hidden).toBe(true)
})

test('keeps the Upload button when the browser cannot submit on selection', () => {
  expect(setup({ canSubmit: false }).submitButton.hidden).toBe(false)
})

test('starts uploading as soon as files are selected and lists each as uploading', () => {
  vi.useFakeTimers({ now: new Date('2026-07-02T09:10:00Z') })
  const page = setup()

  page.select(new File(['one'], 'catch.pdf'), new File(['two'], 'invoice.png'))

  expect(page.form.requestSubmit).toHaveBeenCalledOnce()
  expect(page.startedAtField.value).toBe('2026-07-02T09:10:00.000Z')
  expect(page.displayedRows()).toEqual([
    ['catch.pdf', '02/07/2026 10:10'],
    ['invoice.png', '02/07/2026 10:10']
  ])
  expect(page.table.hidden).toBe(false)
  expect(page.progress.textContent).toBe('2 files are uploading.')
  expect(page.input.disabled).toBe(true)
})

test('announces a single uploading file', () => {
  const page = setup()

  page.select(new File(['one'], 'catch.pdf'))

  expect(page.progress.textContent).toBe('1 file is uploading.')
})

test('does not upload when the selection is cleared', () => {
  const page = setup()

  page.select()

  expect(page.form.requestSubmit).not.toHaveBeenCalled()
  expect(page.startedAtField.value).toBe('')
  expect(page.displayedRows()).toEqual([])
  expect(page.input.disabled).toBe(false)
})

test('keeps the user on the page with the wait error while selected files are still uploading', () => {
  const wait = 'Wait for all files to finish uploading before continuing'
  const page = setup()
  page.select(new File(['one'], 'catch.pdf'))

  const submit = page.continueForm.trigger('submit')

  expect(submit.preventDefault).toHaveBeenCalledOnce()
  expect(page.form.requestSubmit).toHaveBeenCalledOnce()
  const [summary] = page.errors.children
  const [alert] = summary.children
  const [title, body] = alert.children
  const link = body.children[0].children[0].children[0]
  expect(summary.className).toBe('govuk-error-summary')
  expect(alert.attributes.get('role')).toBe('alert')
  expect(title.textContent).toBe('There is a problem')
  expect([link.textContent, link.href]).toEqual([
    wait,
    '#supporting-documents-error'
  ])
  expect(summary.focus).toHaveBeenCalledOnce()
  expect(page.previousInline.remove).toHaveBeenCalledOnce()
  const [inline] = page.heading.after.mock.calls[0]
  expect(inline.id).toBe('supporting-documents-error')
  expect(inline.className).toBe('govuk-error-message')
  expect(inline.children[0].textContent).toBe('Error:')
  expect(inline.children[1]).toBe(` ${wait}`)
  expect(document.title).toBe('Error: Supporting documents')

  page.continueForm.trigger('submit')

  expect(inline.remove).toHaveBeenCalledOnce()
  expect(page.heading.after).toHaveBeenCalledTimes(2)
  expect(document.title).toBe('Error: Supporting documents')
})

test('lets Save and continue submit when no files are uploading from this page', () => {
  const page = setup()

  const submit = page.continueForm.trigger('submit')

  expect(submit.preventDefault).not.toHaveBeenCalled()
  expect(page.errors.children).toEqual([])
  expect(document.title).toBe('Supporting documents')
})

test('updates the file list and announces each status change and the count without navigating', async () => {
  vi.useFakeTimers()
  const replace = vi.fn()
  vi.stubGlobal('window', { setTimeout, location: { replace } })
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ status: 'attaching', fileStatuses: ['accepted'] })
      )
      .mockResolvedValueOnce(
        Response.json({ status: 'ready', fileStatuses: ['accepted'] })
      )
      .mockResolvedValueOnce(new Response('<html></html>'))
  )
  const results = {
    replaceWith: vi.fn(),
    querySelectorAll: () => [
      fileCell('upload-1/file-1', 'catch.pdf', 'Uploading'),
      fileCell('upload-1/file-2', 'statement.pdf', 'Uploaded')
    ]
  }
  const progress = new FakeElement()
  const updated = new FakeElement()
  updated.querySelectorAll = () => [
    fileCell('upload-1/file-1', 'catch.pdf', 'Uploaded'),
    fileCell('upload-1/file-2', 'statement.pdf', 'Uploaded')
  ]
  updated.querySelector = (selector) =>
    selector === '#uploaded-documents-count'
      ? { textContent: '1 document uploaded' }
      : null
  const fields = {
    '#upload-results': results,
    '[data-upload-progress]': progress,
    'input[name="journeyId"]': { value: 'draft-1' }
  }
  stubDocument((selector) => fields[selector])
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return {
          querySelector: (selector) =>
            ({
              ...fields,
              '#upload-results': updated
            })[selector]
        }
      }
    }
  )
  document.querySelectorAll = () =>
    results.replaceWith.mock.calls.length
      ? []
      : [{ dataset: { uploadStatusId: 'upload-1', fileStatuses: 'accepted' } }]
  initUploadDocuments()

  await vi.advanceTimersByTimeAsync(3000)
  expect(replace).not.toHaveBeenCalled()

  await vi.advanceTimersByTimeAsync(3000)
  expect(replace).not.toHaveBeenCalled()
  expect(results.replaceWith).toHaveBeenCalledWith(updated)
  expect(progress.textContent).toBe('catch.pdf: Uploaded. 1 document uploaded')
  expect(vi.getTimerCount()).toBe(0)
})

test.each([
  ['matching page', 'draft-1', '/upload-and-scan/new', '/upload-and-scan/new'],
  [
    'different journey',
    'draft-2',
    '/upload-and-scan/new',
    '/upload-and-scan/old'
  ],
  ['no new upload form', 'draft-1', null, '/upload-and-scan/old']
])(
  'updates the existing upload form action only from a %s',
  async (_label, journeyId, nextAction, expectedAction) => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ status: 'ready', fileStatuses: ['accepted'] })
        )
        .mockResolvedValueOnce(new Response('<html></html>'))
    )
    const form = {
      action: '/upload-and-scan/old',
      setAttribute: vi.fn(function (_name, value) {
        this.action = value
      })
    }
    const input = { form }
    const results = {
      replaceWith: vi.fn(),
      querySelectorAll: () => []
    }
    const updated = {
      querySelectorAll: () => [],
      querySelector: () => ({ textContent: '1 document uploaded' })
    }
    const fields = {
      '#upload-results': results,
      '[data-upload-progress]': new FakeElement(),
      'input[name="journeyId"]': { value: 'draft-1' },
      '[data-module="govuk-file-upload"] input[type="file"]': input
    }
    stubDocument((selector) => fields[selector])
    document.querySelectorAll = () => [
      { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
    ]
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          return {
            querySelector: (selector) =>
              ({
                '#upload-results': updated,
                'input[name="journeyId"]': { value: journeyId },
                '[data-module="govuk-file-upload"] input[type="file"]':
                  nextAction
                    ? {
                        form: {
                          getAttribute: () => nextAction
                        }
                      }
                    : null
              })[selector]
          }
        }
      }
    )
    initUploadDocuments()

    await vi.advanceTimersByTimeAsync(3000)

    expect(form.action).toBe(expectedAction)
    expect(
      document.querySelector(
        '[data-module="govuk-file-upload"] input[type="file"]'
      )
    ).toBe(input)
    expect(results.replaceWith).toHaveBeenCalledTimes(
      journeyId === 'draft-1' ? 1 : 0
    )
  }
)

test.each([
  ['a matching upload page', 503, 'draft-1', true, true],
  ['a different journey', 503, 'draft-2', true, false],
  ['a page without upload results', 503, 'draft-1', false, false],
  ['another HTTP error', 500, 'draft-1', true, false]
])(
  'refreshes after a polling error only for a matching 503 upload page: %s',
  async (_label, status, responseJourneyId, hasResults, shouldRefresh) => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ status: 'ready', fileStatuses: ['accepted'] })
        )
        .mockResolvedValueOnce(new Response('<html></html>', { status }))
    )

    const results = {
      replaceWith: vi.fn(),
      querySelectorAll: () => [fileCell('file-1', 'catch.pdf', 'Uploading')]
    }
    const errors = { replaceWith: vi.fn() }
    const progress = new FakeElement()
    const fields = {
      '#upload-results': results,
      '#upload-errors': errors,
      '[data-upload-progress]': progress,
      'input[name="journeyId"]': { value: 'draft-1' }
    }
    stubDocument((selector) => fields[selector])
    document.querySelectorAll = () => [
      { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
    ]

    const updated = {
      querySelectorAll: () => [fileCell('file-1', 'catch.pdf', 'Uploaded')]
    }
    const message = 'We could not start the upload. Try again.'
    const updatedErrors = { querySelector: () => ({ textContent: message }) }
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          return {
            title: 'Error: Supporting documents',
            querySelector: (selector) =>
              ({
                '#upload-results': hasResults ? updated : null,
                '#upload-errors': updatedErrors,
                'input[name="journeyId"]': { value: responseJourneyId }
              })[selector]
          }
        }
      }
    )
    initUploadDocuments()

    await vi.advanceTimersByTimeAsync(3000)

    expect(results.replaceWith.mock.calls).toEqual(
      shouldRefresh ? [[updated]] : []
    )
    expect(errors.replaceWith.mock.calls).toEqual(
      shouldRefresh ? [[updatedErrors]] : []
    )
    expect(progress.textContent).toBe(
      shouldRefresh ? `catch.pdf: Uploaded. ${message}` : undefined
    )
  }
)

function setupResultsRefresh({
  focus,
  empty = false,
  disabled = false,
  missing = false
}) {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ status: 'ready', fileStatuses: ['accepted'] })
      )
      .mockResolvedValueOnce(new Response('<html></html>'))
  )
  const oldContainer = { scrollLeft: 125, closest: () => null }
  const newContainer = { scrollLeft: 0, focus: vi.fn() }
  const oldForm = { action: 'https://example.test/remove/file-1' }
  const button = { focus: vi.fn(), disabled, closest: () => null }
  const newForm = {
    action: oldForm.action,
    querySelector: () => button
  }
  const sortButton = { focus: vi.fn(), closest: () => null }
  const heading = { focus: vi.fn() }
  const active = {
    container: oldContainer,
    remove: { form: oldForm, closest: () => null },
    sort: { closest: () => ({ cellIndex: 1 }) },
    outside: { closest: () => null }
  }[focus]
  const results = {
    contains: (element) => element !== active || focus !== 'outside',
    querySelector: (selector) =>
      selector === '.app-upload-table-container' ? oldContainer : null,
    querySelectorAll: () => [],
    replaceWith: vi.fn()
  }
  const table = { hidden: empty }
  const updated = {
    querySelector: (selector) =>
      ({
        '.app-upload-table-container': newContainer,
        '[data-upload-table]': table,
        '#supporting-documents': heading,
        '#uploaded-documents-count': { textContent: '1 document uploaded' }
      })[selector],
    querySelectorAll: (selector) =>
      ({
        '[data-file-key]': [],
        form: empty || missing ? [] : [newForm],
        '.app-upload-sort': [null, sortButton]
      })[selector] ?? []
  }
  const fields = {
    '#upload-results': results,
    '[data-upload-progress]': new FakeElement(),
    'input[name="journeyId"]': { value: 'draft-1' }
  }
  stubDocument((selector) => fields[selector])
  document.activeElement = active
  document.querySelectorAll = () => [
    { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
  ]
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return {
          querySelector: (selector) =>
            ({
              '#upload-results': updated,
              'input[name="journeyId"]': { value: 'draft-1' }
            })[selector]
        }
      }
    }
  )
  initUploadDocuments()
  return { newContainer, button, sortButton, heading }
}

test.each([
  ['container', 'newContainer'],
  ['remove', 'button'],
  ['sort', 'sortButton']
])(
  'preserves scroll and restores %s focus after refresh',
  async (focus, target) => {
    const page = setupResultsRefresh({ focus })

    await vi.advanceTimersByTimeAsync(3000)

    expect(page.newContainer.scrollLeft).toBe(125)
    expect(page[target].focus).toHaveBeenCalledWith({ preventScroll: true })
  }
)

test.each(['container', 'remove', 'sort'])(
  'focuses the heading when the table becomes empty while %s is focused',
  async (focus) => {
    const page = setupResultsRefresh({ focus, empty: true })

    await vi.advanceTimersByTimeAsync(3000)

    expect(page.heading.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(page.newContainer.focus).not.toHaveBeenCalled()
    expect(page.sortButton.focus).not.toHaveBeenCalled()
  }
)

test.each(['disabled', 'missing'])(
  'focuses the heading when the matching Remove button is %s',
  async (state) => {
    const page = setupResultsRefresh({ focus: 'remove', [state]: true })

    await vi.advanceTimersByTimeAsync(3000)

    expect(page.heading.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(page.button.focus).not.toHaveBeenCalled()
  }
)

test('does not steal focus from outside the refreshed results', async () => {
  const page = setupResultsRefresh({ focus: 'outside' })

  await vi.advanceTimersByTimeAsync(3000)

  expect(page.newContainer.scrollLeft).toBe(125)
  expect(page.heading.focus).not.toHaveBeenCalled()
  expect(page.newContainer.focus).not.toHaveBeenCalled()
})

test('keeps checking a slow scan without asking for a reload until the upload expires', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, location: { replace: vi.fn() } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      url === '/notification/upload-documents'
        ? new Response('', { status: 500 })
        : Response.json({ status: 'pending', fileStatuses: ['pending'] })
    )
  )
  const message = new FakeElement()
  stubDocument((selector) =>
    selector === '[data-upload-poll-message]' ? message : null
  )
  document.querySelectorAll = () => [
    { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
  ]
  initUploadDocuments()

  await vi.advanceTimersByTimeAsync(3000 * 20)
  expect(fetch).toHaveBeenCalledTimes(20)

  await vi.advanceTimersByTimeAsync(9999)
  expect(fetch).toHaveBeenCalledTimes(20)
  await vi.advanceTimersByTimeAsync(1)
  expect(fetch).toHaveBeenCalledTimes(21)
  expect(message.textContent).toBeUndefined()

  await vi.advanceTimersByTimeAsync(11 * 60 * 1000)
  expect(fetch).toHaveBeenCalledWith('/notification/upload-documents', {
    redirect: 'error',
    cache: 'no-store'
  })
  expect(message.textContent).toBe(
    'Your files are still uploading. Reload the page to check again.'
  )
  expect(vi.getTimerCount()).toBe(0)
})

test('sorts by name, status and actual time, starting in selection order', () => {
  const headers = ['Document name', 'Status', 'Date uploaded'].map(
    (textContent, cellIndex) =>
      Object.assign(new FakeElement(), { textContent, cellIndex })
  )
  const row = (name, status, date, timestamp) => ({
    cells: [
      Object.assign(new FakeElement(), {
        textContent: name,
        querySelector: () => null
      }),
      Object.assign(new FakeElement(), {
        textContent: status,
        querySelector: () => null
      }),
      { textContent: date, dataset: { timestamp } }
    ]
  })
  const body = new FakeElement()
  body.append(
    row('z.pdf', 'Uploaded', '31/01/2026 11:00', '2026-01-31T11:00:50Z'),
    row('a.pdf', 'Uploading', '01/02/2026 08:00', '2026-02-01T08:00:00Z'),
    row('b.pdf', 'Uploaded', '31/01/2026 11:00', '2026-01-31T11:00:10Z')
  )
  const table = { tBodies: [body], querySelectorAll: () => headers }
  stubDocument((selector) =>
    selector === '[data-upload-table]' ? table : null
  )
  document.querySelectorAll = () => []
  initUploadDocuments()
  const names = () => body.children.map((r) => r.cells[0].textContent)
  expect(names()).toEqual(['z.pdf', 'a.pdf', 'b.pdf'])
  headers[0].children[0].trigger('click')
  expect(names()).toEqual(['a.pdf', 'b.pdf', 'z.pdf'])
  headers[1].children[0].trigger('click')
  expect(names()).toEqual(['z.pdf', 'b.pdf', 'a.pdf'])
  headers[2].children[0].trigger('click')
  expect(names()).toEqual(['b.pdf', 'z.pdf', 'a.pdf'])
  expect(headers[2].attributes.get('aria-sort')).toBe('ascending')
  headers[2].children[0].trigger('click')
  expect(names()).toEqual(['a.pdf', 'z.pdf', 'b.pdf'])
  expect(headers[2].attributes.get('aria-sort')).toBe('descending')
  expect(headers[1].attributes.has('aria-sort')).toBe(false)
})

test('stops quietly when only a removed upload is still being checked', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, location: { replace: vi.fn() } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ status: 'pending', fileStatuses: [] }))
  )
  const message = new FakeElement()
  stubDocument((selector) =>
    selector === '[data-upload-poll-message]' ? message : null
  )
  document.querySelectorAll = () => [
    {
      dataset: {
        uploadStatusId: 'upload-1',
        fileStatuses: '',
        uploadRemoved: ''
      }
    }
  ]
  initUploadDocuments()

  await vi.advanceTimersByTimeAsync(3000 * 20)

  expect(fetch).toHaveBeenCalledTimes(20)
  expect(message.textContent).toBeUndefined()
})
