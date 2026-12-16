import { formatUkDateTime } from '#/common/uk-date-time.js'
import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import {
  selectionLimitMessage,
  uploadFailedMessage,
  uploadsUnavailableMessage
} from '#/server/services/supporting-documents/content.js'
import { uploadLimits } from '#/server/services/supporting-documents/limits.js'
import {
  attachedFiles,
  awaitingRemovalWrite,
  blocksSave,
  bySelectionTime,
  emptyUpload,
  fileStatuses,
  inProgress,
  removalPending,
  shownInVisit,
  visitFiles
} from './upload-state.js'
import { currentUploadVisit } from './visit.js'

export const pagePath = '/notification/upload-documents'

export const saveFailureMessage =
  'We could not save your supporting documents. Try again later.'

function uploadDate(timestamp) {
  return timestamp && !Number.isNaN(Date.parse(timestamp))
    ? formatUkDateTime(Date.parse(timestamp))
    : ''
}

function uploadedCount(records) {
  const count = records
    .filter(({ status }) => status === UploadStatus.ready)
    .flatMap(attachedFiles).length
  return `${count} ${count === 1 ? 'document' : 'documents'} uploaded`
}

export const removalFailureMessage =
  'We could not remove the document. Try again later.'

export const noFilesSelectedMessage = 'Select at least one document to upload'

export const uploadingMessage =
  'Wait for all files to finish uploading before continuing'

export function restoreFailurePage(h, request, { statusCode, ...options }) {
  return renderUploadPage(h, request, [], options).code(statusCode)
}

function displayFileStatus(record, file) {
  if (file.status === FileStatus.rejected) {
    return 'failed'
  }
  if (file.status !== FileStatus.accepted) {
    return file.status
  }
  if (!record.saved) {
    return 'pending'
  }
  return record.status === UploadStatus.ready ? 'uploaded' : file.status
}

// Validation errors link to the file selector, or to its section heading while it is disabled and cannot take focus.
function validationErrors({ fileSelectorError, openUpload }) {
  if (!fileSelectorError) {
    return []
  }
  const href = openUpload ? '#supporting-document' : '#documents-to-upload'
  return [{ text: fileSelectorError, href }]
}

// Service failures are not something the importer entered, so they go in a notification banner.
function serviceErrors(records, { error, uploadsUnavailable }) {
  const errors = error ? [error] : []
  if (uploadsUnavailable) {
    errors.push(uploadsUnavailableMessage)
  }
  if (records.some(blocksSave) && error !== saveFailureMessage) {
    errors.push(saveFailureMessage)
  }
  return errors
}

export function renderUploadPage(h, request, records, options = {}) {
  const {
    fileSelectorError,
    openUpload,
    returnedUploadId,
    restoreFailed = false,
    showPendingRemovals = false
  } = options
  const visitId = currentUploadVisit(request)
  // A removed file disappears at once; it only reappears when its removal has failed.
  const listedFiles = (record) =>
    visitFiles(record, visitId).filter(
      (file) => showPendingRemovals || !removalPending(record, file.fileId)
    )
  const displayed = records.filter((record) => shownInVisit(record, visitId))
  const hasPending = displayed.some(
    (record) => inProgress(record) || record.pendingRemovalFileIds?.length
  )
  const errorList = validationErrors(options)
  const { extensions, mimeTypes, formatLabel, sizeLabel, maxFiles } =
    uploadLimits()
  return h.view('notification/upload-documents/index', {
    pageTitle: `${errorList.length ? 'Error: ' : ''}Supporting documents`,
    journeyId: request.app.notificationDraft.id,
    restoreFailed,
    visitId,
    refreshUrl: uploadVisitUrl(request),
    returnedUploadId,
    uploads: displayed
      .filter(({ status }) => status !== UploadStatus.initiated)
      .filter(
        (record) =>
          !emptyUpload(record) &&
          !(record.files?.length && !listedFiles(record).length)
      )
      .sort(bySelectionTime)
      .map((record) => ({
        ...record,
        files: listedFiles(record).map((file) => ({
          ...file,
          status: displayFileStatus(record, file),
          uploadDate: uploadDate(file.uploadStartedAt)
        })),
        // CDP no longer has the upload, so it was interrupted or expired (FISB-56).
        failureReason:
          record.status === UploadStatus.lost ? uploadFailedMessage : undefined,
        inProgress: inProgress(record) || record.pendingRemovalFileIds?.length,
        fileStatuses: fileStatuses(record).join(',')
      })),
    removalChecks: records
      .filter(awaitingRemovalWrite)
      .map(({ uploadId }) => uploadId),
    hasPending,
    uploadUrl: openUpload?.uploadUrl,
    openUploadId: openUpload?.uploadId,
    knownUploadIds: records
      .filter(({ status }) => status !== UploadStatus.initiated)
      .map(({ uploadId }) => uploadId),
    uploadAccept: [...extensions, ...mimeTypes].join(','),
    uploadMaxFiles: maxFiles,
    selectionLimitMessage: selectionLimitMessage(maxFiles),
    uploadHint: `Upload files in ${formatLabel} format. Maximum file size: ${sizeLabel} per file. ${selectionLimitMessage(maxFiles)}.`,
    uploadedCount: uploadedCount(records),
    uploadingMessage,
    fileSelectorError,
    errorList,
    serviceErrors: serviceErrors(displayed, options)
  })
}

export const saveFailure = { error: saveFailureMessage }

// The visit ID keeps this visit's failed files listed after a form posts back to the page.
export function uploadVisitUrl(request) {
  const visitId = currentUploadVisit(request)
  return visitId ? `${pagePath}?${new URLSearchParams({ visitId })}` : pagePath
}

export function redirectToPage(h, request) {
  const path = request.payload?.visitId ? uploadVisitUrl(request) : pagePath
  return h.redirect(path).code(statusCodes.seeOther)
}

// A removed row reappears when its removal has failed.
export const removalFailure = {
  error: removalFailureMessage,
  showPendingRemovals: true
}
