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
  const elements = {
    '[data-module="govuk-file-upload"]': upload,
    '[data-upload-submit]': submitButton,
    '[data-upload-started-at]': startedAtField,
    '[data-upload-progress]': progress,
    '[data-upload-table]': table,
    '[data-upload-preview]': template
  }
  stubDocument((selector) => elements[selector])
  document.querySelectorAll = () => []
  initUploadDocuments()

  return {
    form,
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

test('updates the file list and announces the count without navigating after attachment', async () => {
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
  const results = { replaceWith: vi.fn() }
  const progress = new FakeElement()
  const updated = new FakeElement()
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
  expect(progress.textContent).toBe('1 document uploaded')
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
