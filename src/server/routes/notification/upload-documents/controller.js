import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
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
  loadUploads,
  removalPending,
  uploads,
  visibleFiles
} from './upload-state.js'

// A Remove follows its batch at most from pending to ready to saved.
const maxRemovalPasses = 3
const jsonContentType = 'application/json'

function requireSavedCommodities(request, h) {
  if (
    !Array.isArray(request.app.notification.commodities) ||
    request.app.notification.commodities.length === 0
  ) {
    return h
      .redirect('/notification/commodity-details')
      .code(statusCodes.seeOther)
      .takeover()
  }
  return null
}

const initiationFailureMessage = 'We could not start the upload. Try again.'

const initiationFailure = {
  error: initiationFailureMessage,
  errorHref: '#choose-files'
}

const noUploadsMessage =
  'Upload at least one document successfully before continuing'

const rejectedFilesMessage = 'Remove the rejected files before continuing'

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
    status: 'initiated',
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
        if (json || request.headers.accept?.includes(jsonContentType)) {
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
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }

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
    const pickerId = request.headers['x-upload-picker']
    let openUpload = records.find(
      (record) => record.status === 'initiated' && record.uploadId === pickerId
    )
    if (!openUpload && request.headers['x-upload-results-only'] !== '1') {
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

export const initiateUploadController = retryableOnContention({
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }
    if (!request.headers.accept?.includes(jsonContentType)) {
      // The redirected page allocates its own picker; don't allocate one that no form will use.
      return h.redirect(pagePath).code(statusCodes.seeOther)
    }
    const { records, restoreFailure } = await loadUploads(request)
    if (restoreFailure) {
      return h
        .response({ message: restoreFailure.error })
        .type(jsonContentType)
        .code(restoreFailure.statusCode)
    }
    let batch
    try {
      batch = await newUpload(request)
    } catch (error) {
      request.logger.error(
        { err: error },
        'Failed to initiate supporting document upload'
      )
      return h
        .response({ message: initiationFailureMessage })
        .type(jsonContentType)
        .code(statusCodes.internalServerError)
    }
    await refreshPickers(request, records)
    await addInitiatedUpload(request, batch)
    return h.response({ uploadUrl: batch.uploadUrl }).code(statusCodes.ok)
  }
})

function statusResult(record) {
  const attaching =
    record.status === 'ready' &&
    (inProgress(record) || awaitingRemovalWrite(record))
  return {
    status: attaching ? 'attaching' : record.status,
    fileStatuses: fileStatuses(record)
  }
}

export const uploadStatusController = retryableOnContention(
  {
    async handler(request, h) {
      const prerequisite = requireSavedCommodities(request, h)
      if (prerequisite) {
        return prerequisite
      }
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
        return h.response({ status: 'lost' }).code(statusCodes.notFound)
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
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }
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
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }
    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    const refreshed = await refreshRemovedBatches(request, loaded.records)
    const pickerIds = new Set(
      refreshed
        .filter(({ status }) => status === 'initiated')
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
      (record) => record.status === 'ready' && attachedFiles(record).length
    )

    if (records.some(blocksSave)) {
      return renderUploadPage(h, request, records, {
        error: saveFailureMessage
      }).code(statusCodes.serviceUnavailable)
    }
    if (records.some(inProgress)) {
      return renderUploadPage(h, request, records, {
        tableError: uploadingMessage
      }).code(statusCodes.badRequest)
    }
    if (
      records.some(
        (record) =>
          record.status === 'ready' &&
          visibleFiles(record).some(
            (file) =>
              file.status === FileStatus.rejected &&
              !removalPending(record, file.fileId)
          )
      )
    ) {
      return renderUploadPage(h, request, records, {
        tableError: rejectedFilesMessage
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
