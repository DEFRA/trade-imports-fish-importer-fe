import { config } from '#/config/config.js'
import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import { acceptedMimeTypes } from '#/server/services/supporting-documents/uploader.js'
import {
  attachedFiles,
  awaitingRemovalWrite,
  blocksSave,
  bySelectionTime,
  emptyUpload,
  fileStatuses,
  inProgress,
  removalPending,
  visibleFiles
} from './upload-state.js'

export const pagePath = '/notification/upload-documents'

export const saveFailureMessage =
  'We could not save your supporting documents. Try again later.'

const uploadDateParts = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Europe/London'
})

const fileTypeNames = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG'
}

function formatUploadDate(timestamp) {
  const part = Object.fromEntries(
    uploadDateParts
      .formatToParts(Date.parse(timestamp))
      .map(({ type, value }) => [type, value])
  )
  return `${part.day}/${part.month}/${part.year} ${part.hour}:${part.minute}`
}

function uploadDate(timestamp) {
  return timestamp && !Number.isNaN(Date.parse(timestamp))
    ? formatUploadDate(timestamp)
    : ''
}

function acceptedFileTypes() {
  const names = acceptedMimeTypes.map((type) => fileTypeNames[type] ?? type)
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
    : names.join('')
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

function maximumFileSize() {
  const bytes = config.get('cdpUploaderMaxFileSize')
  if (bytes % 1000000 === 0) {
    return `${bytes / 1000000}MB`
  }
  return `${Math.ceil(bytes / 1000)}KB`
}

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

// Validation errors link to whichever file control is on the page: the picker or the Choose files fallback.
function validationErrors({ fileSelectorError, openUpload }) {
  if (!fileSelectorError) {
    return []
  }
  const href = openUpload?.uploadUrl ? '#supporting-document' : '#choose-files'
  return [{ text: fileSelectorError, href }]
}

// Service failures are not something the importer entered, so they go in a notification banner.
function serviceErrors(records, { error }) {
  const errors = error ? [error] : []
  if (records.some(blocksSave) && error !== saveFailureMessage) {
    errors.push(saveFailureMessage)
  }
  return errors
}

export function renderUploadPage(h, request, records, options = {}) {
  const {
    fileSelectorError,
    openUpload,
    restoreFailed = false,
    showPendingRemovals = false
  } = options
  // A removed file disappears at once; it only reappears when its removal has failed.
  const listedFiles = (record) =>
    visibleFiles(record).filter(
      (file) => showPendingRemovals || !removalPending(record, file.fileId)
    )
  const hasPending = records.some(
    (record) => inProgress(record) || record.pendingRemovalFileIds?.length
  )
  const errorList = validationErrors(options)
  return h.view('notification/upload-documents/index', {
    pageTitle: `${errorList.length ? 'Error: ' : ''}Supporting documents`,
    journeyId: request.app.notificationDraft.id,
    restoreFailed,
    uploads: records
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
    uploadHint: `Upload files in ${acceptedFileTypes()} format. Maximum file size: ${maximumFileSize()} per file. Select no more than ${config.get('uploadMaxFilesPerSelection')} files at a time.`,
    uploadedCount: uploadedCount(records),
    uploadingMessage,
    fileSelectorError,
    errorList,
    serviceErrors: serviceErrors(records, options)
  })
}

export function saveFailurePage(h, request, records) {
  return renderUploadPage(h, request, records, {
    error: saveFailureMessage
  }).code(statusCodes.serviceUnavailable)
}

export function redirectToPage(h) {
  return h.redirect(pagePath).code(statusCodes.seeOther)
}

export function removalFailurePage(h, request, records, openUpload) {
  return renderUploadPage(h, request, records, {
    error: removalFailureMessage,
    openUpload,
    showPendingRemovals: true
  }).code(statusCodes.serviceUnavailable)
}
