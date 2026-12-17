import { statusCodes } from '#/server/common/constants/status-codes.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import { registerUploadSession } from '#/server/services/supporting-documents/client.js'
import { initiateUpload } from '#/server/services/supporting-documents/uploader.js'
import { addInitiatedUpload } from './upload-lifecycle.js'
import {
  pagePath,
  removalFailure,
  renderUploadPage,
  saveFailure
} from './upload-page.js'
import { uploads } from './upload-state.js'
import { currentUploadVisit } from './visit.js'

async function newUpload(request) {
  const { notification, notificationDraft } = request.app
  const initiation = await initiateUpload(
    notificationDraft.id,
    notification.reference,
    pagePath
  )
  await registerUploadSession(request, notification.id, {
    organisationId: request.auth.credentials.organisationId,
    uploadId: initiation.uploadId
  })
  return {
    ...initiation,
    status: UploadStatus.initiated,
    startedAt: new Date().toISOString(),
    visitId: currentUploadVisit(request)
  }
}

// Each CDP session takes one submission, so every rendered selector needs its own.
export async function openPicker(request, records) {
  try {
    const openUpload = await newUpload(request)
    return {
      records: await addInitiatedUpload(request, openUpload),
      openUpload
    }
  } catch (error) {
    request.logger.error(
      { err: error },
      'Failed to initiate supporting document upload'
    )
    // Another tab can change the uploads while initiation waits, so render the latest ones if they can be read.
    const latest = await uploads(request).catch(() => records)
    return { records: latest, unavailable: true }
  }
}

export async function renderWithPicker(h, request, records, options = {}) {
  const picker = await openPicker(request, records)
  return renderUploadPage(h, request, picker.records, {
    ...options,
    openUpload: picker.openUpload,
    uploadsUnavailable: picker.unavailable
  })
}

export async function saveFailurePage(h, request, records) {
  return (await renderWithPicker(h, request, records, saveFailure)).code(
    statusCodes.serviceUnavailable
  )
}

export async function removalFailurePage(h, request, records) {
  return (await renderWithPicker(h, request, records, removalFailure)).code(
    statusCodes.serviceUnavailable
  )
}
