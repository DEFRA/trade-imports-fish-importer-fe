import { formatUkDateTime } from '#/common/uk-date-time.js'
import { initStatusPolling, loadResults } from './upload-documents/polling.js'

const uploadTableSelector = '[data-upload-table]'
const uploadSelector = '[data-module="govuk-file-upload"]'
const fileInputSelector = `${uploadSelector} input[type="file"]`
const errorsSelector = '#upload-errors'
const summarySelector = '.govuk-error-summary'
const bannerSelector = '.govuk-notification-banner'
const pageHeadingSelector = '#supporting-documents-heading'
const documentsToUploadSelector = '#documents-to-upload'
const uploadControlsSelector = '#upload-controls'
const describedByAttribute = 'aria-describedby'
const unavailableFocusSelector =
  '[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"], :disabled'

function createElement(tag, className, text) {
  const node = document.createElement(tag)
  node.className = className
  if (text) {
    node.textContent = text
  }
  return node
}

const fileSelectorErrorId = 'supporting-document-error'
const fileSelectorHref = '#supporting-document'
const selectorErrorTargets = new Set([
  fileSelectorHref,
  documentsToUploadSelector
])

function describeWithError(control) {
  const describedBy = (control?.getAttribute(describedByAttribute) ?? '')
    .split(' ')
    .filter(Boolean)
  if (control && !describedBy.includes(fileSelectorErrorId)) {
    control.setAttribute(
      describedByAttribute,
      [...describedBy, fileSelectorErrorId].join(' ')
    )
  }
}

// A disabled selector cannot take focus, so its error links to the section heading instead.
function selectorErrorHref(input) {
  return input.disabled ? documentsToUploadSelector : fileSelectorHref
}

// Matches the file upload component's own inline error on the selector inside root.
function markSelectorError(root, inline) {
  const upload = root.querySelector(uploadSelector)
  document.querySelector(`#${fileSelectorErrorId}`)?.remove()
  upload.before(inline)
  upload.closest('.govuk-form-group').classList.add('govuk-form-group--error')
  const input = upload.querySelector('input[type="file"]')
  // GOV.UK copied the input's description to its button at start-up, so describe both.
  for (const control of [
    input,
    upload.querySelector('.govuk-file-upload-button')
  ]) {
    describeWithError(control)
  }
  return input
}

// Mirrors the server-rendered summary and the file upload component's inline error.
function showUploadingError(message, initErrorSummary) {
  const summary = document
    .querySelector('[data-upload-error-summary]')
    .content.firstElementChild.cloneNode(true)
  const link = summary.querySelector('.govuk-error-summary__list a')
  link.textContent = message

  const inline = createElement('p', 'govuk-error-message')
  inline.id = fileSelectorErrorId
  inline.append(
    createElement('span', 'govuk-visually-hidden', 'Error:'),
    ` ${message}`
  )

  const input = markSelectorError(document, inline)
  link.setAttribute('href', selectorErrorHref(input))
  document.querySelector(errorsSelector).replaceChildren(summary)
  if (!document.title.startsWith('Error: ')) {
    document.title = `Error: ${document.title}`
  }
  // The GOV.UK component focuses the summary and moves focus to the field when its link is used.
  initErrorSummary(summary)
}

// The kept summary must keep matching the selector, so its error moves to the replacement.
function keepSelectorError(next, inline) {
  if (!inline || next.querySelector(`#${fileSelectorErrorId}`)) {
    return
  }
  const href = selectorErrorHref(markSelectorError(next, inline))
  for (const link of document.querySelectorAll(
    `${errorsSelector} ${summarySelector} a[href]`
  )) {
    if (selectorErrorTargets.has(link.getAttribute('href'))) {
      link.setAttribute('href', href)
    }
  }
}

function showTable(root, table) {
  table.hidden = false
  root.querySelector('[data-uploaded-documents]').hidden = false
}

function initUploadOnSelection(transfer, initErrorSummary) {
  const upload = document.querySelector(uploadSelector)
  const input = upload?.querySelector('input[type="file"]')
  const form = input?.form
  const submitButton = document.querySelector('[data-upload-submit]')
  const instruction = document.querySelector('#upload-on-selection-hint')
  const startedAtField = document.querySelector('[data-upload-started-at]')
  const progress = document.querySelector('[data-upload-progress]')
  const template = document.querySelector('[data-upload-preview]')
  if (
    !input ||
    !instruction ||
    !document.querySelector(uploadTableSelector) ||
    !template ||
    typeof form?.requestSubmit !== 'function'
  ) {
    return
  }

  instruction.hidden = false
  input.setAttribute(
    describedByAttribute,
    [input.getAttribute(describedByAttribute), instruction.id]
      .filter(Boolean)
      .join(' ')
  )
  submitButton.hidden = true
  input.addEventListener('change', () => {
    const files = Array.from(input.files)
    if (transfer.active || files.length === 0) {
      return
    }
    // FISB-79 refuses the whole selection before anything is sent to the uploader.
    if (files.length > Number(form.dataset.uploadMaxFiles)) {
      input.value = ''
      showUploadingError(
        form.dataset.uploadSelectionLimitMessage,
        initErrorSummary
      )
      return
    }
    const table = document.querySelector(uploadTableSelector)
    const selectedAt = new Date()
    const startedAt = formatUkDateTime(selectedAt)
    startedAtField.value = selectedAt.toISOString()
    transfer.uploadId = form.dataset.uploadBatchId
    transfer.rows = files.map((file) => {
      const row = template.content.firstElementChild.cloneNode(true)
      row.querySelector('th').textContent = file.name
      const date = row.querySelector('[data-upload-date]')
      date.textContent = startedAt
      date.dataset.timestamp = startedAtField.value
      return row
    })
    table.tBodies[0].append(...transfer.rows)
    showTable(document, table)
    progress.textContent =
      files.length === 1
        ? '1 file is uploading.'
        : `${files.length} files are uploading.`
    transfer.active = true
    form.requestSubmit()
    // The form data is captured on submit; block a second selection replacing it mid-navigation.
    input.disabled = true
  })
}

const collator = new Intl.Collator('en-GB', {
  sensitivity: 'base',
  numeric: true
})

function compareCells(left, right, direction) {
  if (left.dataset.timestamp !== undefined) {
    const a = Date.parse(left.dataset.timestamp)
    const b = Date.parse(right.dataset.timestamp)
    if (Number.isNaN(a) || Number.isNaN(b)) {
      return Number(Number.isNaN(a)) - Number(Number.isNaN(b))
    }
    return direction * (a - b)
  }
  const label = (cell) =>
    (cell.querySelector('.govuk-tag') ?? cell).textContent.trim()
  return direction * collator.compare(label(left), label(right))
}

function initSorting(sort) {
  const table = document.querySelector(uploadTableSelector)
  if (!table) {
    return
  }
  const headers = table.querySelectorAll('th[data-sortable]')
  const body = table.tBodies[0]
  const selection = new Set(body.children)

  function applySort() {
    for (const row of body.children) {
      selection.add(row)
    }
    const { column, direction } = sort
    for (const header of headers) {
      header.removeAttribute('aria-sort')
    }
    headers[column].setAttribute(
      'aria-sort',
      direction === 1 ? 'ascending' : 'descending'
    )
    body.replaceChildren(
      ...[...selection].toSorted((a, b) =>
        compareCells(a.cells[column], b.cells[column], direction)
      )
    )
  }

  headers.forEach((header, column) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'app-upload-sort'
    button.textContent = header.textContent.trim()
    button.addEventListener('click', () => {
      sort.direction = sort.column === column ? -sort.direction : 1
      sort.column = column
      applySort()
    })
    header.replaceChildren(button)
  })
  if (sort.column !== undefined) {
    applySort()
  }
}

function displayedStatuses(container) {
  return new Map(
    [...container.querySelectorAll('[data-file-key]')].map((cell) => [
      cell.dataset.fileKey,
      {
        name: cell.textContent.trim(),
        status: cell.dataset.fileStatus,
        reason: cell.dataset.fileFailureReason
      }
    ])
  )
}

function statusChanges(before, after) {
  return [...after]
    .filter(([key, { status }]) =>
      before.has(key)
        ? before.get(key).status !== status
        : status !== 'Uploading'
    )
    .map(([, { name, status, reason }]) =>
      [`${name}: ${status}.`, reason && `${reason}.`].filter(Boolean).join(' ')
    )
}

function announceReturnedFailures() {
  const progress = document.querySelector('[data-upload-progress]')
  const uploadId = progress?.dataset?.returnedUploadId
  if (!uploadId) {
    return
  }
  const failures = [
    ...displayedStatuses(document.querySelector('#upload-results'))
  ].filter(
    ([key, { status }]) => status === 'Failed' && key.startsWith(`${uploadId}/`)
  )
  const announcement = statusChanges(new Map(), failures).join(' ')
  if (announcement) {
    window.setTimeout(() => {
      progress.textContent = announcement
    }, 0)
  }
}

function focusFirst(...candidates) {
  const target = candidates.find(
    (element) =>
      element &&
      !element.disabled &&
      !element.hidden &&
      !element.closest?.(unavailableFocusSelector) &&
      element.checkVisibility?.({ visibilityProperty: true }) !== false
  )
  target?.focus({ preventScroll: true })
}

function updatePicker(form, nextForm) {
  const action = nextForm.getAttribute('action')
  if (!action) {
    return
  }
  form.setAttribute('action', action)
  if (nextForm.dataset?.uploadBatchId) {
    form.dataset.uploadBatchId = nextForm.dataset.uploadBatchId
  }
}

function refreshSelector(page, transfer, components, focused) {
  const form = document.querySelector(fileInputSelector)?.form
  const nextForm = page.querySelector(fileInputSelector)?.form
  if (form && nextForm) {
    updatePicker(form, nextForm)
    return
  }
  if (form || nextForm) {
    replaceSelector(page, transfer, components, focused, nextForm)
  }
}

function replaceSelector(page, transfer, components, focused, nextForm) {
  const current = document.querySelector('#upload-selector')
  const next = page.querySelector('#upload-selector')
  if (!current || !next) {
    return
  }
  const restoreFocus = focused && current.contains(focused)
  const inlineError = current.querySelector(`#${fileSelectorErrorId}`)
  current.replaceWith(next)
  if (nextForm) {
    initUploadOnSelection(transfer, components.initErrorSummary)
  }
  // A selector without a form is the disabled one shown while uploads are unavailable.
  if (next.querySelector(fileInputSelector)) {
    components.initFileUpload(next)
    keepSelectorError(next, inlineError)
  }
  if (restoreFocus) {
    focusFirst(
      next.querySelector('.govuk-file-upload-button'),
      next.querySelector(fileInputSelector),
      document.querySelector(documentsToUploadSelector)
    )
  }
}

function matchingErrorLink(summary, focused) {
  const href = focused.getAttribute?.('href')
  if (!summary || !href) {
    return null
  }
  const links = [...summary.querySelectorAll('a[href]')]
  return (
    links.find((link) => link.getAttribute('href') === href) ??
    links.find(
      (link) => link.textContent.trim() === focused.textContent.trim()
    ) ??
    null
  )
}

// Validation errors use the error summary; service failures use a notification banner.
function errorMessage(errors) {
  return (
    errors.querySelector(summarySelector) ??
    errors.querySelector(bannerSelector)
  )
}

// A results refresh carries no validation error, so keep the current one until the user resubmits.
function keepValidationError(current, errors, title) {
  const summary = current.querySelector(summarySelector)
  if (!summary || errors.querySelector(summarySelector)) {
    return title
  }
  errors.prepend(summary)
  return title.startsWith('Error: ') ? title : `Error: ${title}`
}

function refreshErrors(errors, title, focused) {
  const current = document.querySelector(errorsSelector)
  // Check focus first: keeping the summary moves it out of the page, which drops focus.
  const restoreFocus = focused && current.contains(focused)
  document.title = keepValidationError(current, errors, title)
  if (current.innerHTML === errors.innerHTML) {
    return
  }
  current.replaceWith(errors)
  if (restoreFocus) {
    const message = errorMessage(errors)
    focusFirst(
      matchingErrorLink(message, focused),
      message,
      document.querySelector(pageHeadingSelector)
    )
  }
}

// The restore-failure page keeps the guidance and a disabled selector but no table or Save and continue.
function showRestoreFailure({ errors, page }, initFileUpload) {
  const title = page.title
  const controls = document.querySelector(uploadControlsSelector)
  const nextControls = page.querySelector(uploadControlsSelector)
  const current = document.querySelector(errorsSelector)
  const focused = document.activeElement
  const restoreFocus =
    !focused ||
    focused === document.body ||
    current.contains(focused) ||
    controls.contains(focused)
  controls.replaceWith(nextControls)
  initFileUpload(nextControls)
  current.replaceWith(errors)
  document.title = title
  if (restoreFocus) {
    focusFirst(errorMessage(errors))
  }
}

function matchingResultsControl(next, focused, container, nextContainer) {
  const table = next.querySelector(uploadTableSelector)
  if (!table || table.hidden) {
    return null
  }
  if (focused === container) {
    return nextContainer
  }
  const column = focused.closest('th[data-sortable]')?.cellIndex
  if (column !== undefined) {
    return next.querySelectorAll('.app-upload-sort')[column]
  }
  if (focused.form) {
    const form = [...next.querySelectorAll('form')].find(
      (item) => item.action === focused.form.action
    )
    return form?.querySelector('button')
  }
  if (focused.id) {
    return [...next.querySelectorAll('[id]')].find(
      (item) => item.id === focused.id
    )
  }
  return null
}

function preservePreviews(next, transfer) {
  if (!transfer.rows?.length) {
    return
  }
  const knownUploads = JSON.parse(next.dataset.knownUploads ?? '[]')
  if (knownUploads.includes(transfer.uploadId)) {
    transfer.rows = []
    return
  }
  const table = next.querySelector(uploadTableSelector)
  table.tBodies[0].append(...transfer.rows)
  showTable(next, table)
}

function announceChanges(changes, errors, next) {
  document.querySelector('[data-upload-progress]').textContent = [
    ...changes,
    (
      errors?.querySelector('li') ??
      errors?.querySelector('.govuk-notification-banner__heading')
    )?.textContent.trim() ??
      next.querySelector('#uploaded-documents-count').textContent.trim()
  ].join(' ')
}

async function refreshResults(journeyId, sort, transfer, components) {
  const pickerId =
    document.querySelector(fileInputSelector)?.form?.dataset?.uploadBatchId
  const results = await loadResults(journeyId, transfer.active, pickerId)
  if (results?.restoreFailed) {
    showRestoreFailure(results, components.initFileUpload)
    return { stop: false }
  }
  if (results && !results.draftChanged) {
    applyResults(results, sort, transfer, components)
  }
  return { stop: results?.draftChanged === true }
}

function applyResults({ page, errors, next }, sort, transfer, components) {
  const current = document.querySelector('#upload-results')
  const focused = document.activeElement
  const restoreFocus = focused && current.contains(focused)
  const container = current.querySelector?.('.app-upload-table-container')
  const scrollLeft = container?.scrollLeft
  const changes = statusChanges(
    displayedStatuses(current),
    displayedStatuses(next)
  )
  preservePreviews(next, transfer)
  current.replaceWith(next)
  if (!transfer.active) {
    refreshSelector(page, transfer, components, focused)
  }
  initSorting(sort)
  const nextContainer = next.querySelector?.('.app-upload-table-container')
  if (nextContainer && scrollLeft !== undefined) {
    nextContainer.scrollLeft = scrollLeft
  }
  if (restoreFocus) {
    // The Uploaded documents heading is hidden with its section once no rows remain.
    focusFirst(
      matchingResultsControl(next, focused, container, nextContainer),
      next.querySelector('#supporting-documents'),
      document.querySelector(documentsToUploadSelector)
    )
  }
  if (errors) {
    refreshErrors(errors, page.title, focused)
  }
  announceChanges(changes, errors, next)
}

export function initUploadDocuments(initFileUpload, initErrorSummary) {
  const sort = {}
  const transfer = {}
  // Leaving the page now would cancel the transfer before the server knows about it.
  document
    .querySelector(uploadControlsSelector)
    ?.addEventListener('submit', (event) => {
      if (!transfer.active) {
        // The row goes at once; the reloaded page shows it again with an error if the removal fails.
        if (event.target.dataset.uploadRemoval !== undefined) {
          event.target.closest('tr').hidden = true
        }
        return
      }
      const { uploadWaitMessage, uploadRemoval } = event.target.dataset
      const message =
        uploadRemoval === undefined
          ? uploadWaitMessage
          : 'Wait for all files to finish uploading before removing a file'
      if (message) {
        event.preventDefault()
        showUploadingError(message, initErrorSummary)
      }
    })
  initUploadOnSelection(transfer, initErrorSummary)
  initSorting(sort)
  announceReturnedFailures()
  initStatusPolling((journeyId) =>
    refreshResults(journeyId, sort, transfer, {
      initFileUpload,
      initErrorSummary
    })
  )
}
