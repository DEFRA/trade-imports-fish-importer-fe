const uploadPath = '/notification/upload-documents'

function initSelectionPreview() {
  const upload = document.querySelector('[data-module="govuk-file-upload"]')
  const input = upload?.querySelector('input[type="file"]')
  const table = document.querySelector('[data-upload-table]')
  const template = document.querySelector('[data-upload-preview]')
  if (
    !input ||
    !table ||
    !template ||
    typeof globalThis.DataTransfer !== 'function'
  ) {
    return
  }

  const rows = table.tBodies[0]
  const files = Array.from(input.files)
  const syncedChange = new Event('change', { bubbles: true })

  function syncFileInput() {
    const selection = new globalThis.DataTransfer()
    for (const file of files) {
      selection.items.add(file)
    }
    input.files = selection.files
  }

  function removeFile(index) {
    files.splice(index, 1)
    syncFileInput()
    input.dispatchEvent(syncedChange)
    const buttons = showSelectedFiles()
    const next =
      buttons[index] ??
      buttons.at(-1) ??
      upload.querySelector('button') ??
      input
    next.focus()
  }

  function showSelectedFiles() {
    for (const row of rows.querySelectorAll('[data-selected-file]')) {
      row.remove()
    }
    const buttons = files.map((file, index) => {
      const row = template.content.cloneNode(true)
      row.querySelector('th').textContent = file.name
      const button = row.querySelector('button')
      button.setAttribute('aria-label', `Remove ${file.name}`)
      button.addEventListener('click', () => removeFile(index))
      rows.append(row)
      return button
    })
    table.hidden = rows.rows.length === 0
    return buttons
  }

  input.addEventListener(
    'change',
    (event) => {
      if (event === syncedChange) return
      files.push(...input.files)
      syncFileInput()
      showSelectedFiles()
    },
    // Let GOV.UK read the combined FileList when updating its selection count.
    { capture: true }
  )
  showSelectedFiles()
}

function initStatusPolling() {
  const pending = document.querySelectorAll('[data-upload-status-id]')
  if (pending.length === 0) {
    return
  }

  const journeyId = document.querySelector('input[name="journeyId"]')?.value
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
        if (response.status === 404) {
          window.location.replace(uploadPath)
          return
        }
        if (response.ok) {
          const result = await response.json()
          if (
            result.status !== 'pending' ||
            result.fileStatuses.join(',') !== item.dataset.fileStatuses
          ) {
            window.location.replace(uploadPath)
            return
          }
        }
      } catch {
        // Keep the upload and retry the status check.
      }
    }
    if (checks < 20) {
      window.setTimeout(checkStatuses, 3000)
    } else {
      document.querySelector('[data-upload-poll-message]').textContent =
        'Your files are still uploading. Reload the page to check again.'
    }
  }
  window.setTimeout(checkStatuses, 3000)
}

export function initUploadDocuments() {
  initSelectionPreview()
  initStatusPolling()
}
