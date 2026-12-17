import { UploadRefreshHeader } from '#/common/upload-refresh-headers.js'
import { progressSelector } from './announcements.js'

const uploadPath = '/notification/upload-documents'
const pendingStatusSelector = '[data-upload-status-id]'
const journeyField = 'input[name="journeyId"]'
const errorsSelector = '#upload-errors'
const notFoundStatus = 404
const internalServerErrorStatus = 500
const serviceUnavailableStatus = 503
const fastChecks = 20
const fastCheckDelayMs = 3000
const slowCheckDelayMs = 10000

function isRestoreFailure(page, response, journeyId) {
  return (
    !response.ok &&
    Boolean(journeyId) &&
    page.querySelector('[data-upload-restore-failed]')?.dataset
      .uploadRestoreFailed === journeyId
  )
}

function readResults(page, response, journeyId) {
  const errors = page.querySelector(errorsSelector)
  if (errors && isRestoreFailure(page, response, journeyId)) {
    return { page, errors, restoreFailed: true }
  }
  if (response.status === internalServerErrorStatus) {
    return null
  }
  const pageJourneyId = page.querySelector(journeyField)?.value
  // Another tab moved this browser on to a different draft, so this page's uploads are no longer on it.
  if (pageJourneyId && journeyId && pageJourneyId !== journeyId) {
    return { draftChanged: true }
  }
  const next = page.querySelector('#upload-results')
  return next && pageJourneyId === journeyId ? { page, errors, next } : null
}

export async function loadResults(journeyId, active, pickerId) {
  // The server's refresh URL keeps the request in the current upload visit.
  const refreshUrl =
    document.querySelector(progressSelector)?.dataset?.uploadRefreshUrl
  const response = await fetch(refreshUrl || uploadPath, {
    redirect: 'error',
    cache: 'no-store',
    ...(active
      ? { headers: { [UploadRefreshHeader.resultsOnly]: '1' } }
      : pickerId && { headers: { [UploadRefreshHeader.picker]: pickerId } })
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

const StatusCheck = Object.freeze({
  unchanged: 'unchanged',
  changed: 'changed',
  stop: 'stop'
})

function statusOutcome(changed) {
  return changed ? StatusCheck.changed : StatusCheck.unchanged
}

// A removal or save failure comes with the message the refreshed page shows in its banner.
function showsServiceFailure(message) {
  return Boolean(
    document.querySelector(errorsSelector)?.textContent.includes(message)
  )
}

function failureChanged(failure, shownFailure) {
  if (typeof failure.message === 'string') {
    return !showsServiceFailure(failure.message)
  }
  return failure.statusFailure === true && !shownFailure
}

async function checkStatus(item) {
  const uploadId = item.dataset.uploadStatusId
  const response = await fetch(
    `${uploadPath}/status/${encodeURIComponent(uploadId)}`,
    { headers: { accept: 'application/json' }, redirect: 'manual' }
  )
  // The journey guard redirects once this tab's draft is no longer the one being worked on.
  if (response.type === 'opaqueredirect') {
    return StatusCheck.stop
  }
  // The row shows a failed check; refresh only when that starts or stops, not on every retry.
  const shownFailure = item.dataset.statusFailure === 'true'
  if (response.status === serviceUnavailableStatus) {
    const failure = await response.json().catch(() => ({}))
    return statusOutcome(failureChanged(failure, shownFailure))
  }
  if (!response.ok && response.status !== notFoundStatus) {
    return StatusCheck.unchanged
  }
  const result = await response.json()
  return statusOutcome(
    shownFailure ||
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
  let checks = 0

  async function refresh() {
    const outcome = await refreshResults(journeyId)
    pending = outcome?.stop
      ? []
      : document.querySelectorAll(pendingStatusSelector)
  }

  // Returns true once this round of checks has acted on a change.
  async function checkItem(item) {
    try {
      const outcome = await checkStatus(item)
      if (outcome === StatusCheck.stop) {
        pending = []
        return true
      }
      if (outcome === StatusCheck.changed) {
        await refresh()
        return true
      }
    } catch (error) {
      console.warn('Could not refresh supporting document status', error)
    }
    return false
  }

  async function checkStatuses() {
    checks += 1
    for (const item of pending) {
      if (await checkItem(item)) {
        break
      }
    }
    if (!pending.length) {
      return
    }
    window.setTimeout(
      checkStatuses,
      checks < fastChecks ? fastCheckDelayMs : slowCheckDelayMs
    )
  }
  window.setTimeout(checkStatuses, fastCheckDelayMs)
}
