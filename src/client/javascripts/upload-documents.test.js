import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'
import { initUploadDocuments } from './upload-documents.js'

function setup({ canSubmit = true, initialize = true, maxFiles = '20' } = {}) {
  const form = {
    dataset: {
      uploadBatchId: 'upload-2',
      uploadMaxFiles: maxFiles,
      uploadSelectionLimitMessage: `Select no more than ${maxFiles} files at a time`
    },
    ...(canSubmit && { requestSubmit: vi.fn() })
  }
  const input = Object.assign(new FakeElement(), {
    files: [],
    disabled: false,
    form,
    getAttribute(name) {
      return this.attributes.get(name)
    }
  })
  input.setAttribute('aria-describedby', 'supporting-document-hint')
  const instruction = Object.assign(new FakeElement(), {
    id: 'upload-on-selection-hint',
    hidden: true
  })
  const startedAtField = { value: '' }
  const submitButton = new FakeElement()
  submitButton.hidden = false
  const progress = new FakeElement()
  progress.dataset.uploadRefreshUrl =
    '/notification/upload-documents?visitId=current-visit'
  const rows = new FakeElement()
  const table = { hidden: true, tBodies: [rows], querySelectorAll: () => [] }
  const uploadedDocuments = { hidden: true }
  const formGroup = { classList: { add: vi.fn() } }
  // GOV.UK FileUpload copies the input's description to its visible button when it starts.
  const fileButton = Object.assign(new FakeElement(), {
    getAttribute(name) {
      return this.attributes.get(name)
    }
  })
  fileButton.setAttribute(
    'aria-describedby',
    'supporting-document-hint upload-on-selection-hint'
  )
  const upload = {
    querySelector: (selector) =>
      selector === '.govuk-file-upload-button' ? fileButton : input,
    closest: (selector) =>
      selector === '.govuk-form-group' ? formGroup : null,
    before: vi.fn((element) => {
      element.remove = vi.fn()
      elements['#supporting-document-error'] = element
    })
  }
  const template = {
    content: {
      firstElementChild: {
        cloneNode() {
          const name = {}
          const date = { dataset: {} }
          return {
            name,
            date,
            querySelector: (selector) =>
              ({ th: name, '[data-upload-date]': date })[selector]
          }
        }
      }
    }
  }
  const summaryLink = Object.assign(new FakeElement(), {
    textContent: '',
    getAttribute(name) {
      return this.attributes.get(name)
    }
  })
  summaryLink.setAttribute('href', '#supporting-document')
  const summaryTemplate = {
    content: {
      firstElementChild: {
        cloneNode: () =>
          Object.assign(new FakeElement(), {
            link: summaryLink,
            querySelector: (selector) =>
              selector === '.govuk-error-summary__list a' ? summaryLink : null
          })
      }
    }
  }
  const initErrorSummary = vi.fn()
  const continueForm = new FakeElement()
  continueForm.dataset.uploadWaitMessage =
    'Wait for all files to finish uploading before continuing'
  const controls = new FakeElement()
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
    '#upload-controls': controls,
    '#supporting-document-error': previousInline,
    '#upload-errors': errors,
    '#supporting-documents': heading,
    '[data-upload-submit]': submitButton,
    '#upload-on-selection-hint': instruction,
    '[data-upload-started-at]': startedAtField,
    '[data-upload-progress]': progress,
    '[data-upload-table]': table,
    '[data-uploaded-documents]': uploadedDocuments,
    '[data-upload-preview]': template,
    '[data-upload-error-summary]': summaryTemplate
  }
  stubDocument((selector) => elements[selector])
  document.querySelectorAll = () => []
  document.title = 'Supporting documents'
  if (initialize) {
    initUploadDocuments(undefined, initErrorSummary)
  }

  return {
    fileButton,
    form,
    formGroup,
    initErrorSummary,
    upload,
    continueForm,
    errors,
    elements,
    heading,
    previousInline,
    input,
    instruction,
    startedAtField,
    submitButton,
    progress,
    table,
    uploadedDocuments,
    submit(target) {
      const event = { preventDefault: vi.fn(), target }
      target.listeners?.get('submit')?.(event)
      controls.listeners.get('submit')?.(event)
      return event
    },
    select(...files) {
      input.files = files
      input.trigger('change')
    },
    displayedRows: () =>
      rows.children.map(({ name, date }) => [
        name.textContent,
        date.textContent
      ])
  }
}

function fileCell(fileKey, name, fileStatus, fileFailureReason) {
  return {
    textContent: name,
    dataset: { fileKey, fileStatus, fileFailureReason }
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('shows and links the auto-upload instruction without dropping the file hint', () => {
  const { submitButton, input, instruction } = setup()

  expect(submitButton.hidden).toBe(true)
  expect(instruction.hidden).toBe(false)
  expect(input.attributes.get('aria-describedby').split(' ')).toEqual([
    'supporting-document-hint',
    instruction.id
  ])
})

test('keeps the Upload button when the browser cannot submit on selection', () => {
  const { submitButton, input, instruction } = setup({ canSubmit: false })
  expect(submitButton.hidden).toBe(false)
  expect(instruction.hidden).toBe(true)
  expect(input.attributes.get('aria-describedby')).toBe(
    'supporting-document-hint'
  )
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
  expect(page.uploadedDocuments.hidden).toBe(false)
  expect(page.progress.textContent).toBe('2 files are uploading.')
  expect(page.input.disabled).toBe(true)
})

test('announces a single uploading file', () => {
  const page = setup()

  page.select(new File(['one'], 'catch.pdf'))

  expect(page.progress.textContent).toBe('1 file is uploading.')
})

test('preserves transferring previews and blocks refreshed removal forms during a transfer', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  const { elements, table, select, submit, form } = setup({ initialize: false })
  const tableSelector = '[data-upload-table]'
  const journeySelector = 'input[name="journeyId"]'
  const inputSelector = '[data-module="govuk-file-upload"] input[type="file"]'
  const refreshes = []
  function results(currentTable, knownUploads) {
    const body = currentTable.tBodies[0]
    const uploadedDocuments = { hidden: true }
    return {
      dataset: { knownUploads: JSON.stringify(knownUploads) },
      uploadedDocuments,
      querySelector: (selector) =>
        ({
          [tableSelector]: currentTable,
          '[data-uploaded-documents]': uploadedDocuments,
          '#uploaded-documents-count': { textContent: '1 document uploaded' }
        })[selector],
      querySelectorAll: () => [],
      replaceWith(next) {
        elements['#upload-results'] = next
        elements[tableSelector] = next.querySelector(tableSelector)
      },
      removalForms: [
        removalForm('/remove/upload-1/file-1'),
        removalForm('/remove/upload-1')
      ],
      filenames: () => body.children.map(({ name }) => name.textContent)
    }
  }
  const initial = results(table, ['upload-1'])
  const earlier = results({ ...table, tBodies: [new FakeElement()] }, [
    'upload-1'
  ])
  const acknowledged = results({ ...table, tBodies: [new FakeElement()] }, [
    'upload-1',
    'upload-2'
  ])
  const filenames = ['catch.pdf', 'invoice.png']
  acknowledged
    .querySelector(tableSelector)
    .tBodies[0].append(
      ...filenames.map((textContent) => ({ name: { textContent } }))
    )
  elements['#upload-results'] = initial
  const selector = { replaceWith: vi.fn() }
  elements['#upload-selector'] = selector
  elements[journeySelector] = { value: 'draft-1' }
  elements[inputSelector] = { form }
  document.querySelectorAll = () =>
    elements['#upload-results'] === acknowledged
      ? []
      : [{ dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }]
  vi.stubGlobal(
    'fetch',
    vi.fn((url) =>
      Promise.resolve(
        url.includes('/status/')
          ? Response.json({ status: 'ready', fileStatuses: ['accepted'] })
          : new Response('<html></html>')
      )
    )
  )
  refreshes.push(earlier, acknowledged)
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        const next = refreshes.shift()
        return {
          querySelector: (selector) =>
            ({
              [journeySelector]: elements[journeySelector],
              '#upload-results': next,
              '#upload-selector': new FakeElement()
            })[selector]
        }
      }
    }
  )

  initUploadDocuments(undefined, vi.fn())
  select(...filenames.map((name) => new File(['file'], name)))
  expect(initial.filenames()).toEqual(filenames)

  await vi.advanceTimersByTimeAsync(3000)
  expect(fetch).toHaveBeenCalledWith(
    '/notification/upload-documents?visitId=current-visit',
    expect.objectContaining({ headers: { 'x-upload-results-only': '1' } })
  )
  expect(earlier.filenames()).toEqual(filenames)
  expect(earlier.querySelector(tableSelector).hidden).toBe(false)
  expect(earlier.uploadedDocuments.hidden).toBe(false)
  for (const action of elements['#upload-results'].removalForms) {
    expect(submit(action).preventDefault).toHaveBeenCalledOnce()
  }

  await vi.advanceTimersByTimeAsync(3000)
  expect(acknowledged.filenames()).toEqual(filenames)
  expect(form.requestSubmit).toHaveBeenCalledOnce()
  expect(selector.replaceWith).not.toHaveBeenCalled()
})

test('swaps in the disabled selector while uploads are unavailable and enhances a recovered picker once', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  const recovered = setup({ initialize: false })
  recovered.form.getAttribute = () => '/upload-and-scan/recovered'
  recovered.form.setAttribute = vi.fn()
  const initial = setup({ initialize: false })
  const { elements } = initial
  const inputSelector = '[data-module="govuk-file-upload"] input[type="file"]'
  const journeyField = 'input[name="journeyId"]'
  const selectorFields = [
    '[data-module="govuk-file-upload"]',
    '[data-upload-submit]',
    '#upload-on-selection-hint',
    '[data-upload-started-at]',
    '[data-upload-preview]'
  ]
  const heading = Object.assign(new FakeElement(), { hidden: false })
  elements['#documents-to-upload'] = heading
  const enhancedPicker = Object.assign(new FakeElement(), { hidden: false })
  // Uploads are unavailable: the same selector, disabled and outside any form.
  const disabledInput = Object.assign(new FakeElement(), {
    disabled: true,
    form: null
  })
  const disabledButton = Object.assign(new FakeElement(), { disabled: true })
  function selector(picker) {
    return {
      input: picker.input,
      contains: (element) => element === picker.input,
      querySelector: (field) =>
        ({
          [inputSelector]: picker.input,
          '.govuk-file-upload-button': picker.enhanced
        })[field],
      replaceWith(next) {
        elements['#upload-selector'] = next
        elements[inputSelector] = next.input
        for (const field of selectorFields) {
          elements[field] = next.input?.form && recovered.elements[field]
        }
      }
    }
  }
  const unavailable = selector({
    input: disabledInput,
    enhanced: disabledButton
  })
  const picker = selector(recovered)
  const initFileUpload = vi.fn((enhanced) => {
    if (enhanced === picker) {
      expect(recovered.instruction.hidden).toBe(false)
      recovered.input.hidden = true
      recovered.enhanced = enhancedPicker
    }
  })
  const results = {
    contains: () => false,
    replaceWith: vi.fn(),
    querySelectorAll: () => [],
    querySelector: () => ({ textContent: '0 documents uploaded' })
  }
  elements['#upload-selector'] = selector(initial)
  elements[inputSelector] = initial.input
  elements['#upload-results'] = results
  elements[journeyField] = { value: 'draft-1' }
  document.querySelectorAll = () => [
    { dataset: { uploadStatusId: 'earlier', fileStatuses: 'pending' } }
  ]
  const refreshes = [unavailable, picker, selector(recovered)]
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        const next = refreshes.shift()
        return {
          querySelector: (field) =>
            ({
              [inputSelector]: next.input,
              [journeyField]: elements[journeyField],
              '#upload-selector': next,
              '#upload-results': results
            })[field]
        }
      }
    }
  )
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      url.includes('/status/')
        ? Response.json({ status: 'ready', fileStatuses: ['accepted'] })
        : new Response('<html></html>', {
            status: refreshes[0] === unavailable ? 503 : 200
          })
    )
  )
  initUploadDocuments(initFileUpload)
  document.activeElement = initial.input

  await vi.advanceTimersByTimeAsync(3000)
  expect(elements['#upload-selector']).toBe(unavailable)
  expect(initFileUpload).toHaveBeenCalledExactlyOnceWith(unavailable)
  expect(disabledButton.focus).not.toHaveBeenCalled()
  expect(heading.focus).toHaveBeenCalledWith({ preventScroll: true })
  document.activeElement = heading

  await vi.advanceTimersByTimeAsync(6000)
  expect(elements[inputSelector]).toBe(recovered.input)
  expect(initFileUpload).toHaveBeenLastCalledWith(picker)
  expect(initFileUpload).toHaveBeenCalledTimes(2)
  expect(recovered.form.setAttribute).toHaveBeenCalledWith(
    'action',
    '/upload-and-scan/recovered'
  )
  recovered.select(new File(['file'], 'catch.pdf'))
  expect(recovered.form.requestSubmit).toHaveBeenCalledOnce()
})

test('keeps a validation error on the file selector when polling replaces the disabled selector with a live one', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  const inputSelector = '[data-module="govuk-file-upload"] input[type="file"]'
  const describable = (properties) =>
    Object.assign(new FakeElement(), {
      getAttribute(name) {
        return this.attributes.get(name)
      },
      ...properties
    })
  // The server rendered the error on the disabled selector, linked to the section heading.
  const inlineError = { id: 'supporting-document-error' }
  const disabledInput = { disabled: true, form: null }
  const current = {
    contains: () => false,
    querySelector: (selector) =>
      ({
        '#supporting-document-error': inlineError,
        [inputSelector]: disabledInput
      })[selector],
    replaceWith: vi.fn((replacement) => {
      elements['#upload-selector'] = replacement
      elements[inputSelector] = liveInput
    })
  }
  const liveInput = describable({
    disabled: false,
    form: { dataset: { uploadBatchId: 'upload-3' } }
  })
  liveInput.setAttribute('aria-describedby', 'supporting-document-hint')
  const fileButton = describable()
  fileButton.setAttribute('aria-describedby', 'supporting-document-hint')
  const formGroup = { classList: { add: vi.fn() } }
  const upload = {
    before: vi.fn(),
    closest: (selector) =>
      selector === '.govuk-form-group' ? formGroup : null,
    querySelector: (selector) =>
      ({
        'input[type="file"]': liveInput,
        '.govuk-file-upload-button': fileButton
      })[selector]
  }
  const next = {
    querySelector: (selector) =>
      ({
        '[data-module="govuk-file-upload"]': upload,
        [inputSelector]: liveInput
      })[selector]
  }
  const summaryLink = describable()
  summaryLink.setAttribute('href', '#documents-to-upload')
  const otherLink = describable()
  otherLink.setAttribute('href', '#other-field')
  const results = {
    contains: () => false,
    replaceWith: vi.fn(),
    querySelectorAll: () => [],
    querySelector: () => ({ textContent: '0 documents uploaded' })
  }
  const elements = {
    '#upload-selector': current,
    [inputSelector]: disabledInput,
    '#upload-results': results,
    '[data-upload-progress]': new FakeElement(),
    'input[name="journeyId"]': { value: 'draft-1' }
  }
  stubDocument((selector) => elements[selector])
  document.querySelectorAll = (selector) =>
    selector === '#upload-errors .govuk-error-summary a[href]'
      ? [summaryLink, otherLink]
      : [{ dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }]
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return {
          querySelector: (selector) =>
            ({
              [inputSelector]: liveInput,
              'input[name="journeyId"]': { value: 'draft-1' },
              '#upload-selector': next,
              '#upload-results': results
            })[selector]
        }
      }
    }
  )
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      url.includes('/status/')
        ? Response.json({ status: 'ready', fileStatuses: ['accepted'] })
        : new Response('<html></html>')
    )
  )
  const initFileUpload = vi.fn()
  initUploadDocuments(initFileUpload)

  await vi.advanceTimersByTimeAsync(3000)

  expect(current.replaceWith).toHaveBeenCalledExactlyOnceWith(next)
  expect(initFileUpload).toHaveBeenCalledExactlyOnceWith(next)
  expect(upload.before).toHaveBeenCalledExactlyOnceWith(inlineError)
  expect(formGroup.classList.add).toHaveBeenCalledWith(
    'govuk-form-group--error'
  )
  for (const control of [liveInput, fileButton]) {
    expect(control.getAttribute('aria-describedby')).toBe(
      'supporting-document-hint supporting-document-error'
    )
  }
  // The selector can now take focus, so the summary links to it rather than the heading.
  expect(summaryLink.getAttribute('href')).toBe('#supporting-document')
  expect(otherLink.getAttribute('href')).toBe('#other-field')
  vi.clearAllTimers()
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

  const submit = page.submit(page.continueForm)

  expect(submit.preventDefault).toHaveBeenCalledOnce()
  expect(page.form.requestSubmit).toHaveBeenCalledOnce()
  // The summary is cloned from the server-rendered govukErrorSummary and started as a GOV.UK component.
  const [summary] = page.errors.children
  expect(summary.link.textContent).toBe(wait)
  expect(page.initErrorSummary).toHaveBeenCalledExactlyOnceWith(summary)
  expect(page.previousInline.remove).toHaveBeenCalledOnce()
  const [inline] = page.upload.before.mock.calls[0]
  expect(inline.id).toBe('supporting-document-error')
  expect(inline.className).toBe('govuk-error-message')
  expect(inline.children[0].textContent).toBe('Error:')
  expect(inline.children[1]).toBe(` ${wait}`)
  expect(page.formGroup.classList.add).toHaveBeenCalledWith(
    'govuk-form-group--error'
  )
  expect(page.input.getAttribute('aria-describedby')).toBe(
    'supporting-document-hint upload-on-selection-hint supporting-document-error'
  )
  // The selector is disabled during the transfer, so the link goes to the section heading.
  expect(page.input.disabled).toBe(true)
  expect(summary.link.getAttribute('href')).toBe('#documents-to-upload')
  expect(page.fileButton.getAttribute('aria-describedby')).toBe(
    'supporting-document-hint upload-on-selection-hint supporting-document-error'
  )
  expect(document.title).toBe('Error: Supporting documents')

  page.submit(page.continueForm)

  expect(inline.remove).toHaveBeenCalledOnce()
  expect(page.upload.before).toHaveBeenCalledTimes(2)
  expect(page.input.getAttribute('aria-describedby')).toBe(
    'supporting-document-hint upload-on-selection-hint supporting-document-error'
  )
  expect(document.title).toBe('Error: Supporting documents')
})

test('lets Save and continue submit when no files are uploading from this page', () => {
  const page = setup()

  const submit = page.submit(page.continueForm)

  expect(submit.preventDefault).not.toHaveBeenCalled()
  expect(page.errors.children).toEqual([])
  expect(document.title).toBe('Supporting documents')
})

test('refuses the whole selection without uploading any file when it exceeds the configured limit', () => {
  const page = setup({ maxFiles: '2' })
  page.input.value = 'C:\\fakepath\\statement.pdf'
  page.select(
    new File(['one'], 'catch.pdf'),
    new File(['two'], 'invoice.png'),
    new File(['three'], 'statement.pdf')
  )

  const message = 'Select no more than 2 files at a time'
  expect(page.form.requestSubmit).not.toHaveBeenCalled()
  expect(page.displayedRows()).toEqual([])
  expect(page.startedAtField.value).toBe('')
  expect(page.input.value).toBe('')
  const [summary] = page.errors.children
  expect(summary.link.textContent).toBe(message)
  // The input stays enabled, so the error links to it rather than the heading.
  expect(page.input.disabled).toBeFalsy()
  expect(summary.link.getAttribute('href')).toBe('#supporting-document')
  expect(page.initErrorSummary).toHaveBeenCalledExactlyOnceWith(summary)
  const [inline] = page.upload.before.mock.calls[0]
  expect(inline.children[1]).toBe(` ${message}`)

  page.select(new File(['one'], 'catch.pdf'), new File(['two'], 'invoice.png'))
  expect(page.form.requestSubmit).toHaveBeenCalledOnce()
})

function removalForm(path) {
  const row = { hidden: false }
  return {
    row,
    action: `/notification/upload-documents${path}`,
    dataset: { uploadRemoval: '' },
    closest: (selector) => (selector === 'tr' ? row : null)
  }
}

test.each([
  ['Remove', '/remove/upload-1/file-1'],
  ['Remove for an upload without file details', '/remove/upload-1']
])('blocks %s only while a browser transfer is active', (_action, path) => {
  const page = setup()
  const form = removalForm(path)

  expect(page.submit(form).preventDefault).not.toHaveBeenCalled()
  expect(page.errors.children).toEqual([])
  // The row goes at once; the reloaded page shows it again if the removal fails.
  expect(form.row.hidden).toBe(true)
  form.row.hidden = false

  page.form.requestSubmit.mockImplementation(() => {
    expect(page.submit(page.form).preventDefault).not.toHaveBeenCalled()
  })
  page.select(new File(['file'], 'catch.pdf'))
  expect(page.form.requestSubmit).toHaveBeenCalledOnce()
  expect(page.submit(form).preventDefault).toHaveBeenCalledOnce()
  expect(form.row.hidden).toBe(false)

  const [summary] = page.errors.children
  expect(page.initErrorSummary).toHaveBeenCalledExactlyOnceWith(summary)
  const [inline] = page.upload.before.mock.calls[0]
  expect(inline.children[1]).toBe(
    ' Wait for all files to finish uploading before removing a file'
  )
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
  progress.dataset.uploadRefreshUrl =
    '/notification/upload-documents?visitId=current-visit'
  const updated = new FakeElement()
  // Rows new to the list are announced only once they have a result.
  updated.querySelectorAll = () => [
    fileCell('upload-1/file-1', 'catch.pdf', 'Uploaded'),
    fileCell('upload-1/file-2', 'statement.pdf', 'Uploaded'),
    fileCell(
      'upload-2/file-1',
      'invoice.pdf',
      'Failed',
      'The selected file is empty'
    ),
    fileCell('upload-3/file-1', 'permit.pdf', 'Uploading')
  ]
  updated.querySelector = (selector) =>
    selector === '#uploaded-documents-count'
      ? { textContent: '2 documents uploaded' }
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
  expect(fetch).toHaveBeenLastCalledWith(progress.dataset.uploadRefreshUrl, {
    redirect: 'error',
    cache: 'no-store'
  })
  expect(progress.textContent).toBe(
    'catch.pdf: Uploaded. invoice.pdf: Failed. The selected file is empty. 2 documents uploaded'
  )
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
      dataset: { uploadBatchId: 'old' },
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
                          getAttribute: () => nextAction,
                          dataset: { uploadBatchId: 'new' }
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

    expect(fetch).toHaveBeenCalledWith(
      '/notification/upload-documents',
      expect.objectContaining({ headers: { 'x-upload-picker': 'old' } })
    )
    expect(form.action).toBe(expectedAction)
    expect(form.dataset.uploadBatchId).toBe(
      expectedAction === '/upload-and-scan/new' ? 'new' : 'old'
    )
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
  ['a matching upload page', 503, 'draft-1', true, true, false],
  // Another tab moved on to a different draft, so this tab's uploads are no longer on it.
  ['a different journey', 503, 'draft-2', true, false, true],
  ['a page without upload results', 503, 'draft-1', false, false, false],
  ['another HTTP error', 500, 'draft-1', true, false, false],
  // The server rejects the refresh when it discarded an empty upload; the next check tries again.
  ['a rejected refresh', 400, 'draft-1', true, false, false]
])(
  'refreshes after a polling error only for a matching 503 upload page: %s',
  async (
    _label,
    status,
    responseJourneyId,
    hasResults,
    shouldRefresh,
    stopsPolling
  ) => {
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
    const errors = {
      innerHTML: '',
      querySelector: () => null,
      replaceWith: vi.fn()
    }
    const progress = new FakeElement()
    const fields = {
      '#upload-results': results,
      '#upload-errors': errors,
      '[data-upload-progress]': progress,
      'input[name="journeyId"]': { value: 'draft-1' }
    }
    stubDocument((selector) => fields[selector])
    document.querySelectorAll = (selector) =>
      selector === '[data-upload-status-id]'
        ? [{ dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }]
        : []

    const updated = {
      querySelectorAll: () => [fileCell('file-1', 'catch.pdf', 'Uploaded')]
    }
    const message = 'Uploads are not available at the moment. Try again later.'
    const updatedErrors = {
      innerHTML: `<p class="govuk-notification-banner__heading">${message}</p>`,
      querySelector: (selector) =>
        selector === '.govuk-notification-banner__heading'
          ? { textContent: message }
          : null
    }
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          return {
            title: 'Supporting documents',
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
    expect(vi.getTimerCount()).toBe(stopsPolling ? 0 : 1)
    vi.clearAllTimers()
  }
)

test.each([
  [500, 'draft-1', 'body', true],
  [503, 'draft-1', 'controls', true],
  [503, 'draft-1', 'outside', false],
  [503, 'draft-2', 'body', false]
])(
  'handles a %i restore failure for %s with focus in %s (focus banner: %s)',
  async (status, responseJourneyId, focus, focusBanner) => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout })
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        url.includes('/status/')
          ? Promise.resolve(Response.json({ status: 'lost' }, { status: 404 }))
          : Promise.resolve(new Response('<html></html>', { status }))
      )
    )
    const activeElement = new FakeElement()
    const controls = Object.assign(new FakeElement(), {
      replaceWith: vi.fn(),
      contains: (element) => focus === 'controls' && element === activeElement
    })
    // The server's restore-failure controls keep the guidance and a disabled selector.
    const restoredControls = {
      querySelector: (selector) =>
        selector === '[data-module="govuk-file-upload"] input[type="file"]'
          ? { disabled: true }
          : null
    }
    const initFileUpload = vi.fn()
    const errors = { replaceWith: vi.fn(), contains: () => false }
    const banner = Object.assign(new FakeElement(), { hidden: false })
    banner.textContent =
      'We could not load your supporting documents. Refresh the page to try again.'
    const updatedErrors = {
      querySelector: (selector) =>
        selector === '.govuk-notification-banner' ? banner : null
    }
    const fields = {
      '#upload-controls': controls,
      '#upload-errors': errors,
      'input[name="journeyId"]': { value: 'draft-1' }
    }
    stubDocument((selector) => fields[selector])
    document.activeElement = activeElement
    document.body = focus === 'body' ? activeElement : new FakeElement()
    document.querySelectorAll = () =>
      controls.replaceWith.mock.calls.length
        ? []
        : [{ dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }]
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          return {
            title: 'Supporting documents',
            querySelector: (selector) =>
              ({
                '[data-upload-restore-failed]': {
                  dataset: { uploadRestoreFailed: responseJourneyId }
                },
                '#upload-errors': updatedErrors,
                '#upload-controls': restoredControls
              })[selector]
          }
        }
      }
    )
    initUploadDocuments(initFileUpload)

    await vi.advanceTimersByTimeAsync(3000)

    const applies = responseJourneyId === 'draft-1'
    expect(errors.replaceWith.mock.calls).toEqual(
      applies ? [[updatedErrors]] : []
    )
    expect(controls.replaceWith.mock.calls).toEqual(
      applies ? [[restoredControls]] : []
    )
    expect(initFileUpload.mock.calls).toEqual(
      applies ? [[restoredControls]] : []
    )
    expect(banner.focus).toHaveBeenCalledTimes(focusBanner ? 1 : 0)
    expect(vi.getTimerCount()).toBe(applies ? 0 : 1)
  }
)

function setupResultsRefresh({
  focus,
  empty = false,
  disabled = false,
  missing = false,
  activeElement,
  oldErrors,
  newErrors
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
  // With no rows the server hides the whole Uploaded documents section, heading included.
  const heading = {
    id: 'supporting-documents',
    focus: vi.fn(),
    closest: (selector) => (empty && selector.includes('[hidden]') ? {} : null)
  }
  const documentsHeading = { focus: vi.fn() }
  const pageHeading = { focus: vi.fn() }
  const active = {
    container: oldContainer,
    remove: { form: oldForm, closest: () => null },
    sort: { closest: () => ({ cellIndex: 1 }) },
    heading: { id: 'supporting-documents', closest: () => null },
    outside: { closest: () => null }
  }[focus]
  const results = {
    contains: (element) => element === active && focus !== 'outside',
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
        '.app-upload-sort': [null, sortButton],
        '[id]': [heading]
      })[selector] ?? []
  }
  const fields = {
    '#upload-results': results,
    '#upload-errors': oldErrors,
    '#supporting-documents-heading': pageHeading,
    '#documents-to-upload': documentsHeading,
    '[data-upload-progress]': new FakeElement(),
    'input[name="journeyId"]': { value: 'draft-1' }
  }
  stubDocument((selector) => fields[selector])
  document.activeElement = activeElement ?? active
  document.querySelectorAll = () => [
    { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
  ]
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return {
          title: 'Supporting documents',
          querySelector: (selector) =>
            ({
              '#upload-results': updated,
              '#upload-errors': newErrors,
              'input[name="journeyId"]': { value: 'draft-1' }
            })[selector]
        }
      }
    }
  )
  initUploadDocuments()
  return {
    newContainer,
    button,
    sortButton,
    heading,
    documentsHeading,
    pageHeading
  }
}

test.each([
  ['container', 'newContainer'],
  ['remove', 'button'],
  ['sort', 'sortButton'],
  // A previous refresh may have moved focus to the Uploaded documents heading.
  ['heading', 'heading']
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
  'focuses the Documents to upload heading when the table becomes empty while %s is focused',
  async (focus) => {
    const page = setupResultsRefresh({ focus, empty: true })

    await vi.advanceTimersByTimeAsync(3000)

    expect(page.documentsHeading.focus).toHaveBeenCalledWith({
      preventScroll: true
    })
    expect(page.heading.focus).not.toHaveBeenCalled()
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

test.each([
  ['still on the page', true, true, false, '#remove-upload-1-file-1'],
  [
    'removed, with another Failed row',
    false,
    true,
    false,
    '#remove-upload-2-file-9'
  ],
  [
    'removed, with no Failed rows left',
    false,
    false,
    false,
    '#supporting-document'
  ],
  [
    'removed, while uploads are unavailable',
    false,
    false,
    true,
    '#documents-to-upload'
  ],
  [
    'removed, with no file selector on the page',
    false,
    false,
    null,
    '#documents-to-upload'
  ]
])(
  'retargets a kept failed-file error link whose Remove button is %s',
  async (_label, targetExists, failedRowLeft, inputDisabled, href) => {
    setupResultsRefresh({ focus: 'outside' })
    const attributes = new Map([['href', '#remove-upload-1-file-1']])
    const link = {
      getAttribute: (name) => attributes.get(name),
      setAttribute: (name, value) => attributes.set(name, value)
    }
    const remainingRemove = { id: 'remove-upload-2-file-9' }
    const failedCell = {
      closest: (selector) =>
        selector === 'tr' ? { querySelector: () => remainingRemove } : null
    }
    const findAll = document.querySelectorAll
    const find = document.querySelector
    document.querySelectorAll = (selector) =>
      selector.includes('#remove-') ? [link] : findAll(selector)
    document.querySelector = (selector) =>
      ({
        '[data-file-status="Failed"]': failedRowLeft ? failedCell : null,
        '[data-module="govuk-file-upload"] input[type="file"]':
          inputDisabled === null ? null : { disabled: inputDisabled }
      })[selector] ?? find(selector)
    document.getElementById = (id) =>
      targetExists && id === 'remove-upload-1-file-1' ? {} : null

    await vi.advanceTimersByTimeAsync(3000)

    expect(link.getAttribute('href')).toBe(href)
  }
)

test('does not steal focus from outside the refreshed results', async () => {
  const page = setupResultsRefresh({ focus: 'outside' })

  await vi.advanceTimersByTimeAsync(3000)

  expect(page.newContainer.scrollLeft).toBe(125)
  expect(page.heading.focus).not.toHaveBeenCalled()
  expect(page.newContainer.focus).not.toHaveBeenCalled()
})

// Like the DOM, a summary moved into another region (with its link) leaves the old one.
const errorRegions = []
function errorRegion(summary, link, markup) {
  const region = {
    summary,
    link,
    innerHTML: markup,
    contains: (element) =>
      Boolean(element) &&
      (element === region.summary || element === region.link),
    querySelector: (selector) =>
      ({
        '.govuk-error-summary': region.summary,
        li: region.link
      })[selector],
    prepend: vi.fn((node) => {
      const source = errorRegions.find(
        (other) => other !== region && other.summary === node
      )
      region.summary = node
      if (source) {
        region.link = source.link
        source.summary = null
        source.link = null
      }
    }),
    replaceWith: vi.fn()
  }
  errorRegions.push(region)
  return region
}

test.each([
  ['summary', '#supporting-document', 'summary'],
  ['link', '#supporting-document', 'link'],
  ['link', '#supporting-document', 'summary', { hidden: true }],
  // A results refresh has no validation error of its own, so the existing summary stays until resubmission.
  ['link', null, 'kept'],
  ['outside', '#supporting-document', 'outside'],
  ['link', '#supporting-document', 'unchanged']
])(
  'restores %s focus after an error refresh to %s (%s)',
  async (focus, href, target, linkState) => {
    const oldSummary = new FakeElement()
    const oldLink = Object.assign(new FakeElement(), {
      hidden: false,
      textContent: 'Choose your files'
    })
    oldLink.setAttribute('href', '#supporting-document')
    const summary = Object.assign(new FakeElement(), { hidden: false })
    const link = Object.assign(new FakeElement(), {
      hidden: false,
      textContent: oldLink.textContent,
      getAttribute: (name) => (name === 'href' ? href : null),
      ...linkState
    })
    oldLink.getAttribute = (name) => oldLink.attributes.get(name)
    oldSummary.querySelectorAll = () => [oldLink]
    summary.querySelectorAll = () => [link]
    const oldErrors = errorRegion(oldSummary, oldLink, 'before')
    const unchanged = target === 'unchanged'
    const newErrors = errorRegion(
      href && summary,
      href && link,
      unchanged ? 'before' : 'after'
    )
    const { pageHeading } = setupResultsRefresh({
      focus: 'outside',
      activeElement: { summary: oldSummary, link: oldLink }[focus],
      oldErrors,
      newErrors
    })

    await vi.advanceTimersByTimeAsync(3000)

    expect(oldErrors.replaceWith.mock.calls).toEqual(
      unchanged ? [] : [[newErrors]]
    )
    expect(newErrors.prepend.mock.calls).toEqual(
      target === 'kept' ? [[oldSummary]] : []
    )
    expect(oldLink.focus).toHaveBeenCalledTimes(target === 'kept' ? 1 : 0)
    if (target === 'kept') {
      expect(document.title).toBe('Error: Supporting documents')
    }
    expect(summary.focus).toHaveBeenCalledTimes(target === 'summary' ? 1 : 0)
    expect(link.focus).toHaveBeenCalledTimes(target === 'link' ? 1 : 0)
    expect(pageHeading.focus).toHaveBeenCalledTimes(
      target === 'heading' ? 1 : 0
    )
  }
)

test('announces files that already failed when the browser returned from the uploader', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  const progress = new FakeElement()
  progress.dataset.returnedUploadId = 'returned-upload'
  const results = {
    querySelectorAll: () => [
      fileCell(
        'previous-upload/1',
        'previous.pdf',
        'Failed',
        'Previous reason'
      ),
      fileCell(
        'returned-upload/1',
        'empty.pdf',
        'Failed',
        'The selected file is empty'
      ),
      fileCell('returned-upload/2', 'catch.pdf', 'Uploading')
    ]
  }
  const fields = {
    '#upload-results': results,
    '[data-upload-progress]': progress
  }
  stubDocument((selector) => fields[selector])
  document.querySelectorAll = () => []

  initUploadDocuments()
  await vi.runAllTimersAsync()

  expect(progress.textContent).toBe(
    'empty.pdf: Failed. The selected file is empty.'
  )
})

test('announces nothing on return from the uploader when none of its files failed', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  const progress = new FakeElement()
  progress.textContent = ''
  progress.dataset.returnedUploadId = 'returned-upload'
  const results = {
    querySelectorAll: () => [
      fileCell('previous-upload/1', 'previous.pdf', 'Failed', 'Reason'),
      fileCell('returned-upload/1', 'catch.pdf', 'Uploaded')
    ]
  }
  const fields = {
    '#upload-results': results,
    '[data-upload-progress]': progress
  }
  stubDocument((selector) => fields[selector])
  document.querySelectorAll = () => []

  initUploadDocuments()
  await vi.runAllTimersAsync()

  expect(progress.textContent).toBe('')
})

test('keeps checking a slow scan without asking for a reload', async () => {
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
  stubDocument(() => null)
  document.querySelectorAll = () => [
    { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
  ]
  initUploadDocuments()

  await vi.advanceTimersByTimeAsync(3000 * 20)
  expect(fetch).toHaveBeenCalledTimes(20)
  expect(fetch).toHaveBeenLastCalledWith(
    '/notification/upload-documents/status/upload-1',
    { headers: { accept: 'application/json' }, redirect: 'manual' }
  )

  await vi.advanceTimersByTimeAsync(9999)
  expect(fetch).toHaveBeenCalledTimes(20)
  await vi.advanceTimersByTimeAsync(1)
  expect(fetch).toHaveBeenCalledTimes(21)

  await vi.advanceTimersByTimeAsync(20 * 60 * 1000)
  expect(fetch).toHaveBeenCalledTimes(21 + 120)
  expect(fetch).not.toHaveBeenCalledWith(
    '/notification/upload-documents',
    expect.anything()
  )
  expect(vi.getTimerCount()).toBe(1)
  vi.clearAllTimers()
})

test('refreshes once when a status check starts failing and again when it recovers', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout, location: { replace: vi.fn() } })
  const pagePath = '/notification/upload-documents'
  const checks = [503, 503, 503, 200]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) => {
      if (url === pagePath) {
        return new Response('', { status: 500 })
      }
      const status = checks.shift() ?? 200
      return Response.json(
        status === 503
          ? { status: 'pending', statusFailure: true }
          : { status: 'pending', fileStatuses: ['pending'] },
        { status }
      )
    })
  )
  const pageLoads = () => fetch.mock.calls.filter(([url]) => url === pagePath)
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return { querySelector: () => null }
      }
    }
  )
  stubDocument(() => null)
  // The server marks a batch whose last check failed; the page shows that until the next refresh.
  document.querySelectorAll = () => [
    {
      dataset: {
        uploadStatusId: 'upload-1',
        fileStatuses: 'pending',
        ...(pageLoads().length % 2 === 1 && { statusFailure: 'true' })
      }
    }
  ]
  initUploadDocuments()

  await vi.advanceTimersByTimeAsync(3000)
  expect(pageLoads()).toHaveLength(1)

  await vi.advanceTimersByTimeAsync(3000 * 2)
  expect(pageLoads()).toHaveLength(1)

  await vi.advanceTimersByTimeAsync(3000)
  expect(pageLoads()).toHaveLength(2)
  vi.clearAllTimers()
})

test.each([
  [
    'a pending removal fails',
    'We could not remove the document. Try again later.'
  ],
  [
    'the upload store is busy',
    'We could not save your supporting documents. Try again later.'
  ]
])(
  'refreshes once to show the service failure when %s, and keeps checking',
  async (_label, message) => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout })
    const pagePath = '/notification/upload-documents'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === pagePath
          ? new Response('', { status: 500 })
          : Response.json({ message }, { status: 503 })
      )
    )
    const pageLoads = () => fetch.mock.calls.filter(([url]) => url === pagePath)
    const statusChecks = () =>
      fetch.mock.calls.filter(([url]) => url !== pagePath)
    // The refreshed page shows the server's banner with the same message.
    const errors = {
      get textContent() {
        return pageLoads().length ? message : ''
      }
    }
    stubDocument((selector) => (selector === '#upload-errors' ? errors : null))
    vi.stubGlobal(
      'DOMParser',
      class {
        parseFromString() {
          return { querySelector: () => null }
        }
      }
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

    await vi.advanceTimersByTimeAsync(3000)
    expect(pageLoads()).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(3000 * 3)
    expect(pageLoads()).toHaveLength(1)
    expect(statusChecks()).toHaveLength(4)
    expect(vi.getTimerCount()).toBe(1)
    vi.clearAllTimers()
  }
)

test('stops checking once the status check is redirected because another tab moved on to a different draft', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { setTimeout })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  // A manual redirect is exposed to the page as an opaque response with no status or body.
  const redirected = { type: 'opaqueredirect', status: 0, ok: false }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => redirected)
  )
  stubDocument(() => null)
  document.querySelectorAll = () => [
    { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
  ]
  initUploadDocuments()

  await vi.advanceTimersByTimeAsync(3000)
  await vi.advanceTimersByTimeAsync(60 * 1000)

  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledWith(
    '/notification/upload-documents/status/upload-1',
    expect.objectContaining({ redirect: 'manual' })
  )
  expect(vi.getTimerCount()).toBe(0)
  expect(warn).not.toHaveBeenCalled()
  warn.mockRestore()
})

test.each([
  ['fails with a server error', () => new Response('', { status: 500 }), false],
  // A gateway can answer for the service with its own page rather than JSON.
  [
    'is unavailable without details',
    () => new Response('<html></html>', { status: 503 }),
    false
  ],
  [
    'cannot reach the service',
    () => Promise.reject(new TypeError('Failed to fetch')),
    true
  ]
])(
  'keeps checking without refreshing the page when a status check %s',
  async (_label, statusResponse, warns) => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setTimeout })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pagePath = '/notification/upload-documents'
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        url === pagePath ? new Response('<html></html>') : statusResponse()
      )
    )
    stubDocument(() => null)
    document.querySelectorAll = () => [
      { dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }
    ]
    initUploadDocuments()

    await vi.advanceTimersByTimeAsync(3000 * 2)

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${pagePath}/status/upload-1`,
      `${pagePath}/status/upload-1`
    ])
    expect(vi.getTimerCount()).toBe(1)
    expect(warn.mock.calls).toEqual(
      warns
        ? Array.from({ length: 2 }, () => [
            'Could not refresh supporting document status',
            expect.any(TypeError)
          ])
        : []
    )
    warn.mockRestore()
    vi.clearAllTimers()
  }
)

test.each([
  [
    'Document name',
    0,
    ['a.pdf', 'b.pdf', 'z.pdf'],
    ['z.pdf', 'b.pdf', 'a.pdf']
  ],
  // Ties keep selection order in both directions.
  ['Status', 1, ['z.pdf', 'b.pdf', 'a.pdf'], ['a.pdf', 'z.pdf', 'b.pdf']]
])(
  'sorts by %s and reverses the order when the heading is selected again',
  (_column, column, ascending, descending) => {
    const headers = ['Document name', 'Status', 'Date uploaded'].map(
      (textContent, cellIndex) =>
        Object.assign(new FakeElement(), { textContent, cellIndex })
    )
    const cell = (textContent) =>
      Object.assign(new FakeElement(), {
        textContent,
        querySelector: () => null
      })
    const row = (name, status) => ({
      cells: [cell(name), cell(status), { textContent: '', dataset: {} }]
    })
    const body = new FakeElement()
    body.append(
      row('z.pdf', 'Uploaded'),
      row('a.pdf', 'Uploading'),
      row('b.pdf', 'Uploaded')
    )
    const table = { tBodies: [body], querySelectorAll: () => headers }
    stubDocument((selector) =>
      selector === '[data-upload-table]' ? table : null
    )
    document.querySelectorAll = () => []
    initUploadDocuments()
    const names = () => body.children.map((r) => r.cells[0].textContent)
    const sortButton = headers[column].children[0]

    sortButton.trigger('click')
    expect(names()).toEqual(ascending)
    expect(headers[column].attributes.get('aria-sort')).toBe('ascending')

    sortButton.trigger('click')
    expect(names()).toEqual(descending)
    expect(headers[column].attributes.get('aria-sort')).toBe('descending')
  }
)

test('keeps the chosen sort order when the refreshed list replaces the table', async () => {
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
  const sortableTable = (...names) => {
    const headers = ['Document name', 'Status', 'Date uploaded'].map(
      (textContent, cellIndex) =>
        Object.assign(new FakeElement(), { textContent, cellIndex })
    )
    const body = new FakeElement()
    body.append(
      ...names.map((textContent) => ({
        cells: [
          Object.assign(new FakeElement(), {
            textContent,
            querySelector: () => null
          })
        ]
      }))
    )
    return {
      headers,
      tBodies: [body],
      querySelectorAll: () => headers,
      names: () => body.children.map((r) => r.cells[0].textContent)
    }
  }
  const table = sortableTable('a.pdf', 'b.pdf')
  const refreshedTable = sortableTable('a.pdf', 'c.pdf', 'b.pdf')
  const fields = {
    '[data-upload-table]': table,
    '[data-upload-progress]': new FakeElement(),
    'input[name="journeyId"]': { value: 'draft-1' }
  }
  const refreshed = {
    querySelector: (selector) =>
      ({
        '[data-upload-table]': refreshedTable,
        '#uploaded-documents-count': { textContent: '3 documents uploaded' }
      })[selector],
    querySelectorAll: () => []
  }
  fields['#upload-results'] = {
    contains: () => false,
    querySelectorAll: () => [],
    replaceWith(next) {
      fields['#upload-results'] = next
      fields['[data-upload-table]'] = refreshedTable
    }
  }
  stubDocument((selector) => fields[selector])
  document.querySelectorAll = () =>
    fields['#upload-results'] === refreshed
      ? []
      : [{ dataset: { uploadStatusId: 'upload-1', fileStatuses: 'pending' } }]
  vi.stubGlobal(
    'DOMParser',
    class {
      parseFromString() {
        return {
          querySelector: (selector) =>
            ({
              '#upload-results': refreshed,
              'input[name="journeyId"]': { value: 'draft-1' }
            })[selector]
        }
      }
    }
  )
  initUploadDocuments()
  const nameSort = table.headers[0].children[0]
  nameSort.trigger('click')
  nameSort.trigger('click')
  expect(table.names()).toEqual(['b.pdf', 'a.pdf'])

  await vi.advanceTimersByTimeAsync(3000)

  expect(refreshedTable.names()).toEqual(['c.pdf', 'b.pdf', 'a.pdf'])
  expect(refreshedTable.headers[0].attributes.get('aria-sort')).toBe(
    'descending'
  )
  expect(refreshedTable.headers[0].children[0].textContent).toBe(
    'Document name'
  )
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

  body.append(
    row('preview-z.pdf', 'Uploading', '', ''),
    row('preview-a.pdf', 'Uploading', '', '')
  )

  headers[0].children[0].trigger('click')
  expect(names()).toEqual([
    'a.pdf',
    'b.pdf',
    'preview-a.pdf',
    'preview-z.pdf',
    'z.pdf'
  ])
  headers[1].children[0].trigger('click')
  expect(names()).toEqual([
    'z.pdf',
    'b.pdf',
    'a.pdf',
    'preview-z.pdf',
    'preview-a.pdf'
  ])
  // Rows without a date stay last whichever way the dates are sorted.
  headers[2].children[0].trigger('click')
  expect(names()).toEqual([
    'b.pdf',
    'z.pdf',
    'a.pdf',
    'preview-z.pdf',
    'preview-a.pdf'
  ])
  headers[2].children[0].trigger('click')
  expect(names()).toEqual([
    'a.pdf',
    'z.pdf',
    'b.pdf',
    'preview-z.pdf',
    'preview-a.pdf'
  ])
})
