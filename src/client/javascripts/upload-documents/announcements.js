// Screen reader announcements for the Supporting documents page (FISB-56).
export const progressSelector = '[data-upload-progress]'

export function displayedStatuses(container) {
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

export function statusChanges(before, after) {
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

export function announceReturnedFailures() {
  const progress = document.querySelector(progressSelector)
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

export function announceChanges(changes, errors, next) {
  document.querySelector(progressSelector).textContent = [
    ...changes,
    (
      errors?.querySelector('li') ??
      errors?.querySelector('.govuk-notification-banner__heading')
    )?.textContent.trim() ??
      next.querySelector('#uploaded-documents-count').textContent.trim()
  ].join(' ')
}
