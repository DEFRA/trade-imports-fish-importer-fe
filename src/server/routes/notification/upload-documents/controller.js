import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { config } from '#/config/config.js'
import {
  acceptedMimeTypes,
  classifyUploadStatus,
  getUploadStatus,
  initiateUpload
} from '#/server/services/supporting-documents/uploader.js'
import {
  registerUploadSession,
  removeSavedDocument,
  saveDocumentSet
} from '#/server/services/supporting-documents/client.js'

const pagePath = '/notification/upload-documents'
const uploadExpiryMs = 10 * 60 * 1000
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

function acceptedFileTypes() {
  const names = acceptedMimeTypes.map((type) => fileTypeNames[type] ?? type)
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
    : names.join('')
}

function uploadedCount(records) {
  const count = records
    .filter(({ status, saved }) => status === 'ready' && saved)
    .flatMap(({ files }) => files)
    .filter(({ status }) => status === FileStatus.accepted).length
  return `${count} ${count === 1 ? 'document' : 'documents'} uploaded`
}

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

function maximumFileSize() {
  const bytes = config.get('cdpUploaderMaxFileSize')
  if (bytes % 1000000 === 0) {
    return `${bytes / 1000000}MB`
  }
  return `${Math.ceil(bytes / 1000)}KB`
}

function toUploaderFileStatus(status) {
  return status === FileStatus.accepted
    ? FileStatus.complete
    : FileStatus.rejected
}

async function uploads(request) {
  const draftId = request.app.notificationDraft.id
  const records =
    await request.server.app.supportingDocumentUploads.get(draftId)
  return (records ?? []).map((record) => {
    if (
      record.status !== FileStatus.accepted &&
      record.status !== FileStatus.rejected
    ) {
      return record
    }
    const {
      filename,
      fileId,
      status,
      errorMessage,
      s3Key,
      s3Bucket,
      ...batch
    } = record
    return {
      ...batch,
      status: 'ready',
      uploadedAt: record.startedAt,
      files: [
        {
          filename,
          fileId,
          status,
          fileStatus: toUploaderFileStatus(status),
          errorMessage,
          s3Key,
          s3Bucket
        }
      ]
    }
  })
}

async function saveUploads(request, records) {
  await request.server.app.supportingDocumentUploads.set(
    request.app.notificationDraft.id,
    records
  )
}

async function newUpload(request) {
  const { notification, notificationDraft } = request.app
  const redirectUrl = `${request.server.info.protocol}://${request.info.host}${pagePath}`
  const initiation = await initiateUpload(
    notificationDraft.id,
    notification.reference,
    redirectUrl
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

function renderUploadPage(
  h,
  request,
  records,
  { uploadUrl, error, errorHref = '#supporting-documents' } = {}
) {
  const hasPending = records.some(({ status }) => status === 'pending')
  const openUploadUrl =
    uploadUrl ?? records.find(({ status }) => status === 'initiated')?.uploadUrl
  return h.view('notification/upload-documents/index', {
    pageTitle: `${error ? 'Error: ' : ''}Supporting documents`,
    journeyId: request.app.notificationDraft.id,
    uploads: records
      .filter(({ status }) => status !== 'initiated')
      .map((record) => ({
        ...record,
        uploadDate: record.uploadedAt
          ? formatUploadDate(record.uploadedAt)
          : null,
        fileStatuses: fileStatuses(record).join(',')
      })),
    hasPending,
    uploadUrl: hasPending ? undefined : openUploadUrl,
    uploadHint: `Upload files in ${acceptedFileTypes()} format. Maximum file size: ${maximumFileSize()} per file.`,
    uploadedCount: uploadedCount(records),
    errorList: error ? [{ text: error, href: errorHref }] : []
  })
}

function canCheck({ status }) {
  return status === 'initiated' || status === 'pending'
}

function fileStatuses({ files }) {
  return (files ?? []).map(({ status }) => status)
}

async function fetchUploadUpdate(request, record, returned) {
  try {
    const update = classifyUploadStatus(await getUploadStatus(record.statusUrl))
    if (
      update.status === 'initiated' &&
      (returned || record.status === 'pending')
    ) {
      return { status: 'ready', files: [], statusFailure: false }
    }
    return { ...update, statusFailure: false }
  } catch (error) {
    request.logger.error({ err: error }, 'Failed to check upload status')
    return { statusFailure: true, ...(returned && { status: 'pending' }) }
  }
}

async function refreshUploads(request, batches, returned = false) {
  const updates = new Map(
    await Promise.all(
      batches.map(async (batch) => [
        batch.uploadId,
        await fetchUploadUpdate(request, batch, returned)
      ])
    )
  )
  const records = await uploads(request)
  const refreshed = records.map((record) => {
    const update = updates.get(record.uploadId)
    if (!update || !canCheck(record)) {
      return record
    }
    const updated = { ...record, ...update }
    if (updated.status === 'pending' || updated.status === 'ready') {
      updated.uploadedAt ??= new Date().toISOString()
    }
    return updated
  })
  if (refreshed.some((record, index) => record !== records[index])) {
    await saveUploads(request, refreshed)
  }
  return refreshed
}

async function refreshUpload(request, record, returned) {
  const refreshed = await refreshUploads(request, [record], returned)
  return (
    refreshed.find(({ uploadId }) => uploadId === record.uploadId) ?? {
      status: 'lost'
    }
  )
}

export const uploadDocumentsController = {
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) return prerequisite

    let records = await uploads(request)
    let initiationFailed = false
    if (records.length === 0) {
      let batch
      try {
        batch = await newUpload(request)
      } catch (error) {
        request.logger.error(
          { err: error },
          'Failed to initiate supporting document upload'
        )
        initiationFailed = true
      }
      if (batch) {
        records = [batch]
        await saveUploads(request, records)
      }
    }

    const { draftId, returnId, uploadId, check } = request.query
    const sameDraft = draftId === request.app.notificationDraft.id
    const returned = records.find(
      (record) =>
        canCheck(record) &&
        ((sameDraft && returnId && record.returnId === returnId) ||
          (uploadId && record.uploadId === uploadId))
    )
    if (returned) {
      await refreshUpload(request, returned, true)
      records = await uploads(request)
    } else if (sameDraft && check === '1') {
      records = await refreshUploads(
        request,
        records.filter(({ status }) => status === 'pending')
      )
    }

    const now = Date.now()
    const expired = records.map((record) =>
      canCheck(record) &&
      now - Date.parse(record.uploadedAt ?? record.startedAt) > uploadExpiryMs
        ? { ...record, status: 'expired' }
        : record
    )
    if (expired.some((record, index) => record !== records[index])) {
      records = expired
      await saveUploads(request, records)
    }

    const open = records.find(({ status }) => status === 'initiated')
    const page = renderUploadPage(h, request, records, {
      uploadUrl: open?.uploadUrl,
      ...(initiationFailed && initiationFailure)
    })
    return initiationFailed ? page.code(statusCodes.serviceUnavailable) : page
  }
}

export const initiateUploadController = {
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) return prerequisite
    const records = await uploads(request)
    let batch = records.find(({ status }) => status === 'initiated')
    if (!batch) {
      try {
        batch = await newUpload(request)
      } catch (error) {
        request.logger.error(
          { err: error },
          'Failed to initiate supporting document upload'
        )
        if (!request.headers.accept?.includes('application/json')) {
          return renderUploadPage(h, request, records, initiationFailure).code(
            statusCodes.serviceUnavailable
          )
        }
        return h
          .response({ message: initiationFailureMessage })
          .type('application/json')
          .code(statusCodes.internalServerError)
      }
      await saveUploads(request, [...records, batch])
    }
    if (request.headers.accept?.includes('application/json')) {
      return h.response({ uploadUrl: batch.uploadUrl }).code(statusCodes.ok)
    }
    return h.redirect(pagePath).code(statusCodes.seeOther)
  }
}

export const uploadStatusController = {
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) return prerequisite
    const record = (await uploads(request)).find(
      ({ uploadId }) => uploadId === request.params.uploadId
    )
    if (!record) {
      return h.response({ status: 'lost' }).code(statusCodes.notFound)
    }
    const updated = canCheck(record)
      ? await refreshUpload(request, record)
      : record
    if (updated.statusFailure && canCheck(updated)) {
      return h
        .response({ status: updated.status, statusFailure: true })
        .code(statusCodes.serviceUnavailable)
    }
    return h
      .response({ status: updated.status, fileStatuses: fileStatuses(updated) })
      .code(statusCodes.ok)
  }
}

export const removeUploadController = {
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) return prerequisite
    const { uploadId, fileId } = request.params
    const records = await uploads(request)
    const saved = fileId
      ? records.find((record) => record.uploadId === uploadId && record.saved)
      : null
    if (saved?.files.some((file) => file.fileId === fileId)) {
      try {
        await removeSavedDocument(
          request,
          uploadId,
          fileId,
          request.auth.credentials.organisationId
        )
      } catch (error) {
        request.logger.error(
          { err: error },
          'Failed to remove saved supporting document'
        )
        return renderUploadPage(h, request, records, {
          error: 'We could not remove the document. Try again later.'
        }).code(statusCodes.serviceUnavailable)
      }
    }
    const updated = records.flatMap((record) => {
      if (record.uploadId !== uploadId) return [record]
      if (!fileId) return []
      if (record.status !== 'ready') return [record]
      const files = record.files.filter((file) => file.fileId !== fileId)
      return files.length ? [{ ...record, files }] : []
    })
    await saveUploads(request, updated)
    return h.redirect(pagePath).code(statusCodes.seeOther)
  }
}

export const saveUploadsController = {
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) return prerequisite
    const records = await uploads(request)
    const hasPending = records.some(({ status }) => status === 'pending')
    const hasAccepted = records.some(
      ({ status, files }) =>
        status === 'ready' &&
        files.some((file) => file.status === FileStatus.accepted)
    )

    if (hasPending) {
      return renderUploadPage(h, request, records, {
        error:
          'Wait for your supporting documents to be checked or discard the pending upload'
      }).code(statusCodes.badRequest)
    }
    if (!hasAccepted) {
      return renderUploadPage(h, request, records, {
        error: 'Add at least one accepted supporting document'
      }).code(statusCodes.badRequest)
    }

    try {
      const unsaved = records.filter(
        (record) =>
          record.status === 'ready' && record.files.length && !record.saved
      )
      const results = await Promise.allSettled(
        unsaved.map((record) =>
          saveDocumentSet(request, record.uploadId, {
            organisationId: request.auth.credentials.organisationId,
            uploadStatus: 'ready',
            files: record.files.map(
              ({ status, uploadFile, ...file }) =>
                uploadFile ?? {
                  ...file,
                  fileStatus: file.fileStatus ?? toUploaderFileStatus(status)
                }
            )
          })
        )
      )
      const savedIds = new Set(
        unsaved
          .filter((_record, index) => results[index].status === 'fulfilled')
          .map(({ uploadId }) => uploadId)
      )
      if (savedIds.size) {
        await saveUploads(
          request,
          records.map((record) =>
            savedIds.has(record.uploadId) ? { ...record, saved: true } : record
          )
        )
      }
      const failures = results
        .filter((result) => result.status === 'rejected')
        .map((result) => result.reason)
      if (failures.length) {
        throw new AggregateError(failures, 'Document set requests failed')
      }
    } catch (error) {
      request.logger.error(
        { err: error },
        'Failed to save supporting documents'
      )
      return renderUploadPage(h, request, records, {
        error: 'We could not save your supporting documents. Try again later.'
      }).code(statusCodes.serviceUnavailable)
    }

    return h
      .redirect('/notification/review-extracted-information')
      .code(statusCodes.seeOther)
  }
}
