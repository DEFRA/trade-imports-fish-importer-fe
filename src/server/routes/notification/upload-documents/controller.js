import { UploadRefreshHeader } from '#/common/upload-refresh-headers.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import { clearFailedFilesMessage } from '#/server/services/supporting-documents/content.js'
import { UploadStoreContentionError } from '#/server/services/supporting-documents/upload-store.js'
import {
  openPicker,
  removalFailurePage,
  renderWithPicker,
  saveFailurePage
} from './picker.js'
import { removeUpload, resumeSavedRemovals } from './removal.js'
import {
  attachUploads,
  canCheck,
  newlyReturnedUploadId,
  recoverPickers,
  refreshPageUploads,
  refreshHiddenBatches,
  refreshUpload
} from './upload-lifecycle.js'
import {
  noFilesSelectedMessage,
  removalFailureMessage,
  removalFailure,
  renderUploadPage,
  restoreFailurePage,
  saveFailureMessage,
  uploadingMessage
} from './upload-page.js'
import {
  attachStuck,
  attachedFiles,
  awaitingRemovalWrite,
  blocksSave,
  discardEmptyUploads,
  fileStatuses,
  inProgress,
  listsFailedFile,
  recordsShownInVisit,
  shownInVisit,
  loadUploads,
  uploads
} from './upload-state.js'
import { currentUploadVisit } from './visit.js'

// A Remove follows its batch at most from pending to ready to saved.
const maxRemovalPasses = 3
const jsonContentType = 'application/json'

const noUploadsMessage =
  'Upload at least one document successfully before continuing'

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
        return saveFailurePage(h, request, await uploads(request))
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
    const returnedUploadId = newlyReturnedUploadId(request, resumed.records)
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
    let uploadsUnavailable = false
    if (
      !openUpload &&
      request.headers[UploadRefreshHeader.resultsOnly] !== '1'
    ) {
      const opened = await openPicker(request, records)
      records = opened.records
      openUpload = opened.openUpload
      uploadsUnavailable = opened.unavailable === true
    }
    const picker = { openUpload, uploadsUnavailable, returnedUploadId }
    if (resumed.removalFailed) {
      return renderUploadPage(h, request, records, {
        ...removalFailure,
        ...picker
      }).code(statusCodes.serviceUnavailable)
    }
    if (refreshed.discarded) {
      return renderUploadPage(h, request, records, {
        ...picker,
        fileSelectorError: noFilesSelectedMessage
      }).code(statusCodes.badRequest)
    }
    return renderUploadPage(h, request, records, picker).code(
      uploadsUnavailable ? statusCodes.serviceUnavailable : statusCodes.ok
    )
  }
})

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
    return saveFailurePage(h, request, records)
  }
})

export const saveUploadsController = retryableOnContention({
  async handler(request, h) {
    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    // A file whose removal is unconfirmed may still be attached, so settle it before continuing.
    const resumed = await resumeSavedRemovals(request, loaded.records)
    if (resumed.removalFailed) {
      return removalFailurePage(h, request, resumed.records)
    }
    const visitId = currentUploadVisit(request)
    const refreshed = await refreshHiddenBatches(request, resumed.records)
    const pickerIds = new Set(
      refreshed
        .filter(({ status }) => status === UploadStatus.initiated)
        .map(({ uploadId }) => uploadId)
    )
    const recovered = await recoverPickers(request, refreshed)
    // Send due removal writes and let an explicit Continue retry a temporarily exhausted set.
    await attachUploads(
      request,
      recovered.records,
      (record) =>
        !record.attachConflict &&
        (pickerIds.has(record.uploadId) ||
          !shownInVisit(record, visitId) ||
          attachStuck(record)),
      { allowExhausted: true }
    )
    // Another tab can start a removal while Continue waits on CDP, so validate the latest uploads.
    const settled = await resumeSavedRemovals(request, await uploads(request))
    if (settled.removalFailed) {
      return removalFailurePage(h, request, settled.records)
    }
    const records = settled.records
    const hasAttached = records.some(
      (record) =>
        record.status === UploadStatus.ready && attachedFiles(record).length
    )

    const displayed = recordsShownInVisit(records, visitId)
    if (recovered.unverified || displayed.some(blocksSave)) {
      return saveFailurePage(h, request, records)
    }
    if (displayed.some(inProgress)) {
      return (
        await renderWithPicker(h, request, records, {
          fileSelectorError: uploadingMessage
        })
      ).code(statusCodes.badRequest)
    }
    if (displayed.some((record) => listsFailedFile(record, visitId))) {
      return (
        await renderWithPicker(h, request, records, {
          fileSelectorError: clearFailedFilesMessage,
          linkToFailedFile: true
        })
      ).code(statusCodes.badRequest)
    }
    if (!hasAttached) {
      return (
        await renderWithPicker(h, request, records, {
          fileSelectorError: noUploadsMessage
        })
      ).code(statusCodes.badRequest)
    }

    return h
      .redirect('/notification/review-extracted-information')
      .code(statusCodes.seeOther)
  }
})
