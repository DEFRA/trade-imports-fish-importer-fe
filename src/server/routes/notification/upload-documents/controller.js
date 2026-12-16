import { UploadRefreshHeader } from '#/common/upload-refresh-headers.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import { registerUploadSession } from '#/server/services/supporting-documents/client.js'
import { UploadStoreContentionError } from '#/server/services/supporting-documents/upload-store.js'
import { initiateUpload } from '#/server/services/supporting-documents/uploader.js'
import { removeUpload, resumeSavedRemovals } from './removal.js'
import {
  addInitiatedUpload,
  attachUploads,
  canCheck,
  refreshPageUploads,
  refreshPickers,
  refreshRemovedBatches,
  refreshUpload
} from './upload-lifecycle.js'
import {
  noFilesSelectedMessage,
  pagePath,
  removalFailureMessage,
  removalFailurePage,
  renderUploadPage,
  restoreFailurePage,
  saveFailureMessage,
  uploadingMessage
} from './upload-page.js'
import {
  allRemoved,
  attachStuck,
  attachedFiles,
  awaitingRemovalWrite,
  blocksSave,
  discardEmptyUploads,
  fileStatuses,
  inProgress,
  listsFailedFile,
  loadUploads,
  uploads
} from './upload-state.js'

// A Remove follows its batch at most from pending to ready to saved.
const maxRemovalPasses = 3
const jsonContentType = 'application/json'

const initiationFailure = {
  error: 'We could not start the upload. Try again.'
}

const noUploadsMessage =
  'Upload at least one document successfully before continuing'

const failedFilesMessage = 'Remove each failed file before continuing'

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
    startedAt: new Date().toISOString()
  }
}

// A contended update did not commit; earlier changes (such as a pending removal) remain retryable.
function retryableOnContention(controller, { json = false } = {}) {
  return {
    async handler(request, h) {
      try {
        return await controller.handler(request, h)
      } catch (error) {
        if (!(error instanceof UploadStoreContentionError)) {
          throw error
        }
        request.logger.error(
          { err: error },
          'Supporting document uploads kept changing during an update'
        )
        if (json) {
          return h
            .response({ message: saveFailureMessage })
            .type(jsonContentType)
            .code(statusCodes.serviceUnavailable)
        }
        return renderUploadPage(h, request, await uploads(request), {
          error: saveFailureMessage
        }).code(statusCodes.serviceUnavailable)
      }
    }
  }
}

export const uploadDocumentsController = retryableOnContention({
  async handler(request, h) {
    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    const resumed = await resumeSavedRemovals(request, loaded.records)
    const refreshed = await discardEmptyUploads(
      request,
      await refreshPageUploads(request, resumed.records)
    )
    let records = refreshed.records

    // A results refresh can keep the picker already held by this page, not another tab's.
    const pickerId = request.headers[UploadRefreshHeader.picker]
    let openUpload = records.find(
      (record) =>
        record.status === UploadStatus.initiated && record.uploadId === pickerId
    )
    if (
      !openUpload &&
      request.headers[UploadRefreshHeader.resultsOnly] !== '1'
    ) {
      try {
        openUpload = await newUpload(request)
      } catch (error) {
        request.logger.error(
          { err: error },
          'Failed to initiate supporting document upload'
        )
        return renderUploadPage(h, request, records, initiationFailure).code(
          statusCodes.serviceUnavailable
        )
      }
      records = await addInitiatedUpload(request, openUpload)
    }
    if (resumed.removalFailed) {
      return removalFailurePage(h, request, records, openUpload)
    }
    if (refreshed.discarded) {
      return renderUploadPage(h, request, records, {
        openUpload,
        fileSelectorError: noFilesSelectedMessage
      }).code(statusCodes.badRequest)
    }
    return renderUploadPage(h, request, records, { openUpload })
  }
})

// Without JavaScript, Choose files posts here; the page then allocates its own picker.
export const initiateUploadController = {
  handler(_request, h) {
    return h.redirect(pagePath).code(statusCodes.seeOther)
  }
}

function statusResult(record) {
  const attaching =
    record.status === UploadStatus.ready &&
    (inProgress(record) || awaitingRemovalWrite(record))
  return {
    status: attaching ? UploadStatus.attaching : record.status,
    fileStatuses: fileStatuses(record)
  }
}

export const uploadStatusController = retryableOnContention(
  {
    async handler(request, h) {
      const current = await uploads(request)
      const resumed = await resumeSavedRemovals(
        request,
        current,
        request.params.uploadId
      )
      if (resumed.removalFailed) {
        return h
          .response({ message: removalFailureMessage })
          .code(statusCodes.serviceUnavailable)
      }
      const record = resumed.records.find(
        ({ uploadId }) => uploadId === request.params.uploadId
      )
      if (!record) {
        return h
          .response({ status: UploadStatus.lost })
          .code(statusCodes.notFound)
      }
      const refreshed = canCheck(record)
        ? await refreshUpload(request, record)
        : record
      if (refreshed.statusFailure && canCheck(refreshed)) {
        return h
          .response({ status: refreshed.status, statusFailure: true })
          .code(statusCodes.serviceUnavailable)
      }
      const updated =
        (await attachUploads(request, await uploads(request))).find(
          ({ uploadId }) => uploadId === record.uploadId
        ) ?? refreshed
      return h.response(statusResult(updated)).code(statusCodes.ok)
    }
  },
  { json: true }
)

export const removeUploadController = retryableOnContention({
  async handler(request, h) {
    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    let records = loaded.records
    for (let pass = 0; pass < maxRemovalPasses; pass++) {
      const result = await removeUpload(request, h, records)
      if (result.response) {
        return result.response
      }
      records = result.records
    }
    return renderUploadPage(h, request, records, {
      error: saveFailureMessage
    }).code(statusCodes.serviceUnavailable)
  }
})

export const saveUploadsController = retryableOnContention({
  async handler(request, h) {
    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    const refreshed = await refreshRemovedBatches(request, loaded.records)
    const pickerIds = new Set(
      refreshed
        .filter(({ status }) => status === UploadStatus.initiated)
        .map(({ uploadId }) => uploadId)
    )
    // Send due removal writes and let an explicit Continue retry a temporarily exhausted set.
    const records = await attachUploads(
      request,
      await refreshPickers(request, refreshed, true),
      (record) =>
        !record.attachConflict &&
        (pickerIds.has(record.uploadId) ||
          allRemoved(record) ||
          attachStuck(record)),
      { allowExhausted: true }
    )
    const hasAttached = records.some(
      (record) =>
        record.status === UploadStatus.ready && attachedFiles(record).length
    )

    if (records.some(blocksSave)) {
      return renderUploadPage(h, request, records, {
        error: saveFailureMessage
      }).code(statusCodes.serviceUnavailable)
    }
    if (records.some(inProgress)) {
      return renderUploadPage(h, request, records, {
        fileSelectorError: uploadingMessage
      }).code(statusCodes.badRequest)
    }
    if (records.some(listsFailedFile)) {
      return renderUploadPage(h, request, records, {
        fileSelectorError: failedFilesMessage
      }).code(statusCodes.badRequest)
    }
    if (!hasAttached) {
      return renderUploadPage(h, request, records, {
        fileSelectorError: noUploadsMessage
      }).code(statusCodes.badRequest)
    }

    return h
      .redirect('/notification/review-extracted-information')
      .code(statusCodes.seeOther)
  }
})
