const uploadPath = '/notification/upload-documents'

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

function initUploadOnSelection() {
  const upload = document.querySelector('[data-module="govuk-file-upload"]')
  const input = upload?.querySelector('input[type="file"]')
  const form = input?.form
  const submitButton = document.querySelector('[data-upload-submit]')
  const startedAtField = document.querySelector('[data-upload-started-at]')
  const progress = document.querySelector('[data-upload-progress]')
  const template = document.querySelector('[data-upload-preview]')
  if (
    !input ||
    !document.querySelector('[data-upload-table]') ||
    !template ||
    typeof form?.requestSubmit !== 'function'
  ) {
    return
  }

  submitButton.hidden = true

  input.addEventListener('change', () => {
    const files = Array.from(input.files)
    if (files.length === 0) return
    const table = document.querySelector('[data-upload-table]')
    const selectedAt = new Date()
    const startedAt = formatUploadDate(selectedAt)
    startedAtField.value = selectedAt.toISOString()
    const rows = table.tBodies[0]
    for (const file of files) {
      const row = template.content.cloneNode(true)
      row.querySelector('th').textContent = file.name
      row.querySelector('[data-upload-date]').textContent = startedAt
      rows.append(row)
    }
    table.hidden = false
    progress.textContent =
      files.length === 1
        ? '1 file is uploading.'
        : `${files.length} files are uploading.`
    form.requestSubmit()
    // The form data is captured on submit; block a second selection replacing it mid-navigation.
    input.disabled = true
  })
}

const journeyField = 'input[name="journeyId"]'

async function refreshResults(journeyId) {
  const response = await fetch(uploadPath, {
    redirect: 'error',
    cache: 'no-store'
  })
  if (!response.ok) return
  const page = new globalThis.DOMParser().parseFromString(
    await response.text(),
    'text/html'
  )
  const next = page.querySelector('#upload-results')
  if (!next || page.querySelector(journeyField)?.value !== journeyId) return

  const focusedForm = document.activeElement?.form
  const current = document.querySelector('#upload-results')
  const restoreFocus = focusedForm && current.contains(focusedForm)
  current.replaceWith(next)
  if (restoreFocus) {
    const form = [...next.querySelectorAll('form')].find(
      (item) => item.action === focusedForm.action
    )
    const target =
      form?.querySelector('button') ??
      next.querySelector('#supporting-documents')
    target.focus({ preventScroll: true })
  }
  const errors = page.querySelector('#upload-errors')
  if (errors) {
    document.querySelector('#upload-errors').replaceWith(errors)
    document.title = page.title
  }
  document.querySelector('[data-upload-progress]').textContent =
    errors?.querySelector('li')?.textContent.trim() ??
    next.querySelector('#uploaded-documents-count').textContent.trim()
}

function initStatusPolling() {
  let pending = document.querySelectorAll('[data-upload-status-id]')
  if (pending.length === 0) {
    return
  }

  const journeyId = document.querySelector(journeyField)?.value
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
        if (!response.ok && response.status !== 404) continue
        const result = await response.json()
        if (
          response.status === 404 ||
          !['pending', 'attaching'].includes(result.status) ||
          result.fileStatuses.join(',') !== item.dataset.fileStatuses
        ) {
          await refreshResults(journeyId)
          pending = document.querySelectorAll('[data-upload-status-id]')
          break
        }
      } catch (error) {
        console.warn('Could not refresh supporting document status', error)
      }
    }
    if (!pending.length) return
    if (checks < 20) {
      window.setTimeout(checkStatuses, 3000)
    } else if (
      [...pending].some((item) => item.dataset.uploadRemoved === undefined)
    ) {
      document.querySelector('[data-upload-poll-message]').textContent =
        'Your files are still uploading. Reload the page to check again.'
    }
  }
  window.setTimeout(checkStatuses, 3000)
}

export function initUploadDocuments() {
  initUploadOnSelection()
  initStatusPolling()
}
