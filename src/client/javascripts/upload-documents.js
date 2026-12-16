const uploadPath = '/notification/upload-documents'
const uploadTableSelector = '[data-upload-table]'
const pendingStatusSelector = '[data-upload-status-id]'
const fileInputSelector = '[data-module="govuk-file-upload"] input[type="file"]'
const notFoundStatus = 404
const internalServerErrorStatus = 500
const serviceUnavailableStatus = 503
const pollingLimitMinutes = 11

const uploadDateParts = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Europe/London'
})

function formatUploadDate(date) {
  const part = Object.fromEntries(
    uploadDateParts.formatToParts(date).map(({ type, value }) => [type, value])
  )
  return `${part.day}/${part.month}/${part.year} ${part.hour}:${part.minute}`
}

function createElement(tag, className, text) {
  const node = document.createElement(tag)
  node.className = className
  if (text) {
    node.textContent = text
  }
  return node
}

// Mirrors the server-rendered summary and inline error for the same message.
function showUploadingError(message) {
  const link = createElement('a', '', message)
  link.href = '#supporting-documents-error'
  const item = createElement('li', '')
  item.append(link)
  const list = createElement('ul', 'govuk-list govuk-error-summary__list')
  list.append(item)
  const body = createElement('div', 'govuk-error-summary__body')
  body.append(list)
  const alert = createElement('div', '')
  alert.setAttribute('role', 'alert')
  alert.append(
    createElement('h2', 'govuk-error-summary__title', 'There is a problem'),
    body
  )
  const summary = createElement('div', 'govuk-error-summary')
  summary.append(alert)

  const inline = createElement('p', 'govuk-error-message')
  inline.id = 'supporting-documents-error'
  inline.tabIndex = -1
  inline.append(
    createElement('span', 'govuk-visually-hidden', 'Error:'),
    ` ${message}`
  )

  document.querySelector('#supporting-documents-error')?.remove()
  document.querySelector('#supporting-documents').after(inline)
  document.querySelector('#upload-errors').replaceChildren(summary)
  if (!document.title.startsWith('Error: ')) {
    document.title = `Error: ${document.title}`
  }
  summary.tabIndex = -1
  summary.focus()
}

function initUploadOnSelection(transfer) {
  const upload = document.querySelector('[data-module="govuk-file-upload"]')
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
    'aria-describedby',
    [input.getAttribute('aria-describedby'), instruction.id]
      .filter(Boolean)
      .join(' ')
  )
  submitButton.hidden = true
  input.addEventListener('change', () => {
    const files = Array.from(input.files)
    if (transfer.active || files.length === 0) {
      return
    }
    const table = document.querySelector(uploadTableSelector)
    const selectedAt = new Date()
    const startedAt = formatUploadDate(selectedAt)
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
    table.hidden = false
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

const journeyField = 'input[name="journeyId"]'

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
      { name: cell.textContent.trim(), status: cell.dataset.fileStatus }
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
    .map(([, { name, status }]) => `${name}: ${status}.`)
}

function refreshSelector(page) {
  const form = document.querySelector(fileInputSelector)?.form
  const nextForm = page.querySelector(fileInputSelector)?.form
  if (form && nextForm) {
    const action = nextForm.getAttribute('action')
    if (action) {
      form.setAttribute('action', action)
      if (nextForm.dataset?.uploadBatchId) {
        form.dataset.uploadBatchId = nextForm.dataset.uploadBatchId
      }
    }
  } else if (Boolean(form) !== Boolean(nextForm)) {
    const current = document.querySelector('#upload-selector')
    const next = page.querySelector('#upload-selector')
    if (current && next) {
      current.replaceWith(next)
      return nextForm ? next : undefined
    }
  }
}

async function refreshResults(journeyId, sort, transfer, initFileUpload) {
  const pickerId =
    document.querySelector(fileInputSelector)?.form?.dataset?.uploadBatchId
  const response = await fetch(uploadPath, {
    redirect: 'error',
    cache: 'no-store',
    ...(transfer.active
      ? { headers: { 'x-upload-results-only': '1' } }
      : pickerId && { headers: { 'x-upload-picker': pickerId } })
  })
  const { status } = response
  if (
    !response.ok &&
    status !== internalServerErrorStatus &&
    status !== serviceUnavailableStatus
  ) {
    return
  }
  const page = new globalThis.DOMParser().parseFromString(
    await response.text(),
    'text/html'
  )
  const errors = page.querySelector('#upload-errors')
  if (
    !response.ok &&
    journeyId &&
    page.querySelector('[data-upload-restore-failed]')?.dataset
      .uploadRestoreFailed === journeyId &&
    errors
  ) {
    document.querySelector('#upload-controls').remove()
    document.querySelector('#upload-errors').replaceWith(errors)
    document.title = page.title
    const summary = errors.querySelector('.govuk-error-summary')
    if (summary) {
      summary.tabIndex = -1
      summary.focus()
    }
    return
  }
  if (status === internalServerErrorStatus) {
    return
  }
  const next = page.querySelector('#upload-results')
  if (!next || page.querySelector(journeyField)?.value !== journeyId) {
    return
  }

  const current = document.querySelector('#upload-results')
  const focused = document.activeElement
  const restoreFocus = focused && current.contains(focused)
  const focusedForm = focused?.form
  const focusedColumn = focused?.closest('th[data-sortable]')?.cellIndex
  const container = current.querySelector?.('.app-upload-table-container')
  const scrollLeft = container?.scrollLeft
  const changes = statusChanges(
    displayedStatuses(current),
    displayedStatuses(next)
  )
  if (transfer.rows?.length) {
    const knownUploads = JSON.parse(next.dataset.knownUploads ?? '[]')
    if (knownUploads.includes(transfer.uploadId)) {
      transfer.rows = []
    } else {
      const table = next.querySelector(uploadTableSelector)
      table.tBodies[0].append(...transfer.rows)
      table.hidden = false
    }
  }
  current.replaceWith(next)
  if (!transfer.active) {
    const recoveredPicker = refreshSelector(page)
    if (recoveredPicker) {
      initUploadOnSelection(transfer)
      initFileUpload(recoveredPicker)
    }
  }
  initSorting(sort)
  const nextContainer = next.querySelector?.('.app-upload-table-container')
  if (nextContainer && scrollLeft !== undefined) {
    nextContainer.scrollLeft = scrollLeft
  }
  if (restoreFocus) {
    const table = next.querySelector(uploadTableSelector)
    let target
    if (table && !table.hidden) {
      if (focused === container) {
        target = nextContainer
      } else if (focusedColumn !== undefined) {
        target = next.querySelectorAll('.app-upload-sort')[focusedColumn]
      } else if (focusedForm) {
        const form = [...next.querySelectorAll('form')].find(
          (item) => item.action === focusedForm.action
        )
        target = form?.querySelector('button')
      } else if (focused.id) {
        target = [...next.querySelectorAll('[id]')].find(
          (item) => item.id === focused.id
        )
      }
    }
    if (
      !target ||
      target.disabled ||
      target.closest?.('[hidden], [inert], [aria-hidden="true"]')
    ) {
      target = next.querySelector('#supporting-documents')
    }
    target?.focus({ preventScroll: true })
  }
  if (errors) {
    document.querySelector('#upload-errors').replaceWith(errors)
    document.title = page.title
  }
  document.querySelector('[data-upload-progress]').textContent = [
    ...changes,
    errors?.querySelector('li')?.textContent.trim() ??
      next.querySelector('#uploaded-documents-count').textContent.trim()
  ].join(' ')
}

const fastChecks = 20
const fastCheckDelayMs = 3000
const slowCheckDelayMs = 10000
// Uploads expire on the server after 10 minutes; a final refresh after that shows the expiry.
const pollingLimitMs = pollingLimitMinutes * 60 * 1000

function initStatusPolling(sort, transfer, initFileUpload) {
  let pending = document.querySelectorAll(pendingStatusSelector)
  if (pending.length === 0) {
    return
  }

  const journeyId = document.querySelector(journeyField)?.value
  const pollingStartedAt = Date.now()
  let checks = 0

  async function checkStatuses() {
    checks += 1
    for (const item of pending) {
      const uploadId = item.dataset.uploadStatusId
      try {
        const response = await fetch(
          `${uploadPath}/status/${encodeURIComponent(uploadId)}?journeyId=${encodeURIComponent(journeyId ?? '')}`,
          { headers: { accept: 'application/json' } }
        )
        if (!response.ok && response.status !== notFoundStatus) {
          continue
        }
        const result = await response.json()
        if (
          response.status === notFoundStatus ||
          !['pending', 'attaching'].includes(result.status) ||
          result.fileStatuses.join(',') !== item.dataset.fileStatuses
        ) {
          await refreshResults(journeyId, sort, transfer, initFileUpload)
          pending = document.querySelectorAll(pendingStatusSelector)
          break
        }
      } catch (error) {
        console.warn('Could not refresh supporting document status', error)
      }
    }
    if (!pending.length) {
      return
    }
    if (Date.now() - pollingStartedAt < pollingLimitMs) {
      window.setTimeout(
        checkStatuses,
        checks < fastChecks ? fastCheckDelayMs : slowCheckDelayMs
      )
      return
    }
    try {
      await refreshResults(journeyId, sort, transfer, initFileUpload)
      pending = document.querySelectorAll(pendingStatusSelector)
    } catch (error) {
      console.warn('Could not refresh supporting document status', error)
    }
    if ([...pending].some((item) => item.dataset.uploadRemoved === undefined)) {
      document.querySelector('[data-upload-poll-message]').textContent =
        'Your files are still uploading. Reload the page to check again.'
    }
  }
  window.setTimeout(checkStatuses, fastCheckDelayMs)
}

export function initUploadDocuments(initFileUpload) {
  const sort = {}
  const transfer = {}
  // Leaving the page now would cancel the transfer before the server knows about it.
  const continueForm = document.querySelector('[data-upload-wait-message]')
  continueForm?.addEventListener('submit', (event) => {
    if (transfer.active) {
      event.preventDefault()
      showUploadingError(continueForm.dataset.uploadWaitMessage)
    }
  })
  initUploadOnSelection(transfer)
  initSorting(sort)
  initStatusPolling(sort, transfer, initFileUpload)
}
