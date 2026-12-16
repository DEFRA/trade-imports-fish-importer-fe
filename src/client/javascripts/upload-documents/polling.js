const uploadPath = '/notification/upload-documents'
const pendingStatusSelector = '[data-upload-status-id]'
const journeyField = 'input[name="journeyId"]'
const notFoundStatus = 404
const internalServerErrorStatus = 500
const serviceUnavailableStatus = 503
const fastChecks = 20
const fastCheckDelayMs = 3000
const slowCheckDelayMs = 10000
// Uploads expire on the server after 10 minutes; a final refresh after that shows the expiry.
const pollingLimitMinutes = 11
const pollingLimitMs = pollingLimitMinutes * 60 * 1000

function readResults(page, response, journeyId) {
  const errors = page.querySelector('#upload-errors')
  if (
    !response.ok &&
    journeyId &&
    page.querySelector('[data-upload-restore-failed]')?.dataset
      .uploadRestoreFailed === journeyId &&
    errors
  ) {
    return { page, errors, restoreFailed: true }
  }
  if (response.status === internalServerErrorStatus) {
    return null
  }
  const next = page.querySelector('#upload-results')
  return next && page.querySelector(journeyField)?.value === journeyId
    ? { page, errors, next }
    : null
}

export async function loadResults(journeyId, active, pickerId) {
  const response = await fetch(uploadPath, {
    redirect: 'error',
    cache: 'no-store',
    ...(active
      ? { headers: { 'x-upload-results-only': '1' } }
      : pickerId && { headers: { 'x-upload-picker': pickerId } })
  })
  if (
    !response.ok &&
    response.status !== internalServerErrorStatus &&
    response.status !== serviceUnavailableStatus
  ) {
    return null
  }
  const page = new globalThis.DOMParser().parseFromString(
    await response.text(),
    'text/html'
  )
  return readResults(page, response, journeyId)
}

async function statusChanged(item, journeyId) {
  const uploadId = item.dataset.uploadStatusId
  const response = await fetch(
    `${uploadPath}/status/${encodeURIComponent(uploadId)}?journeyId=${encodeURIComponent(journeyId ?? '')}`,
    { headers: { accept: 'application/json' } }
  )
  if (!response.ok && response.status !== notFoundStatus) {
    return false
  }
  const result = await response.json()
  return (
    response.status === notFoundStatus ||
    !['pending', 'attaching'].includes(result.status) ||
    result.fileStatuses.join(',') !== item.dataset.fileStatuses
  )
}

export function initStatusPolling(refreshResults) {
  let pending = document.querySelectorAll(pendingStatusSelector)
  if (pending.length === 0) {
    return
  }

  const journeyId = document.querySelector(journeyField)?.value
  const pollingStartedAt = Date.now()
  let checks = 0

  async function refresh() {
    await refreshResults(journeyId)
    pending = document.querySelectorAll(pendingStatusSelector)
  }

  async function checkStatuses() {
    checks += 1
    for (const item of pending) {
      try {
        if (await statusChanged(item, journeyId)) {
          await refresh()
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
      await refresh()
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
