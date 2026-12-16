import { randomUUID } from 'node:crypto'
import { config } from '#/config/config.js'
import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

const acceptedExtensions = ['.pdf', '.jpg', '.jpeg', '.png']
export const acceptedMimeTypes = ['application/pdf', 'image/jpeg', 'image/png']
const requestTimeoutMs = 10000

function uploaderUrl(path) {
  const base = config.get('cdpUploaderUrl')
  if (!base) {
    throw new Error('CDP Uploader URL is not configured')
  }
  if (cdpEnvironmentIsDeployed() && !config.get('cdpDocumentsBucket')) {
    throw new Error('CDP Uploader S3 bucket is not configured')
  }
  return new URL(path, base.endsWith('/') ? base : `${base}/`).toString()
}

function cdpEnvironmentIsDeployed() {
  return config.get('cdpEnvironment') !== 'local'
}

// The deployed uploader only accepts a relative redirect. Locally it makes it absolute from the browser's Referer.
export async function initiateUpload(
  draftId,
  notificationReference,
  redirectPath
) {
  const returnId = randomUUID()
  const redirect = `${redirectPath}?${new URLSearchParams({ draftId, returnId })}`
  const initiateUrl = uploaderUrl('initiate')
  const response = await fetch(initiateUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      redirect,
      s3Bucket: config.get('cdpDocumentsBucket'),
      s3Path: `notifications/${notificationReference}`,
      mimeTypes: acceptedMimeTypes,
      maxFileSize: config.get('cdpUploaderMaxFileSize')
    }),
    signal: AbortSignal.timeout(requestTimeoutMs)
  })
  if (!response.ok) {
    throw new Error(
      `CDP Uploader initiate failed with status ${response.status}`
    )
  }
  const result = await response.json()
  if (
    !result?.uploadId ||
    !result.uploadUrl ||
    typeof result.statusUrl !== 'string' ||
    !result.statusUrl.trim()
  ) {
    throw new Error('CDP Uploader initiate returned an incomplete response')
  }
  const statusUrl = new URL(result.statusUrl, initiateUrl)
  if (
    !['http:', 'https:'].includes(statusUrl.protocol) ||
    statusUrl.username ||
    statusUrl.password
  ) {
    throw new Error('CDP Uploader initiate returned an invalid status URL')
  }
  // On CDP the browser posts to /upload-and-scan on our own hostname; locally it posts to the uploader directly.
  const uploadUrl = cdpEnvironmentIsDeployed()
    ? result.uploadUrl
    : new URL(result.uploadUrl, uploaderUrl('/')).toString()

  return {
    uploadId: result.uploadId,
    uploadUrl,
    statusUrl: statusUrl.toString(),
    returnId
  }
}

export async function getUploadStatus(statusUrl) {
  if (!statusUrl) {
    throw new Error('No status URL saved for this CDP upload')
  }
  const response = await fetch(statusUrl, {
    redirect: 'error',
    signal: AbortSignal.timeout(requestTimeoutMs)
  })
  if (response.status === statusCodes.notFound) {
    return { uploadStatus: 'lost' }
  }
  if (!response.ok) {
    throw new Error(`CDP Uploader status failed with status ${response.status}`)
  }
  return response.json()
}

function classifyFile(file) {
  const {
    fileId,
    filename,
    contentType,
    fileStatus,
    contentLength,
    checksumSha256,
    detectedContentType,
    errorCode,
    errorMessage
  } = file
  const invalidFormat =
    fileStatus === FileStatus.complete &&
    !acceptedMimeTypes.includes(detectedContentType) &&
    !acceptedExtensions.some((extension) =>
      filename?.toLowerCase().endsWith(extension)
    )
  // Never forward storage details when we reject a completed file locally.
  const { s3Key, s3Bucket } = invalidFormat ? {} : file
  const uploadFile = {
    fileId,
    filename,
    contentType,
    fileStatus,
    contentLength,
    checksumSha256,
    detectedContentType,
    s3Key,
    s3Bucket,
    errorCode,
    errorMessage
  }
  const details = { fileId, filename, uploadFile }
  if (fileStatus === FileStatus.complete) {
    if (!invalidFormat) {
      return { ...details, status: FileStatus.accepted }
    }
    const formatError = 'The selected file must be a PDF, JPG or PNG'
    return {
      ...details,
      uploadFile: {
        ...uploadFile,
        fileStatus: FileStatus.rejected,
        errorMessage: formatError
      },
      status: FileStatus.rejected,
      errorMessage: formatError
    }
  }
  if (fileStatus === FileStatus.rejected) {
    return {
      ...details,
      status: FileStatus.rejected,
      errorMessage: file.errorMessage ?? 'This file was rejected'
    }
  }
  return { ...details, status: FileStatus.pending }
}

const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/

// The browser sets this hidden form field at file selection; without JavaScript it is empty.
function selectionTime(value) {
  return typeof value === 'string' &&
    isoTimestamp.test(value) &&
    !Number.isNaN(Date.parse(value))
    ? value
    : null
}

export function classifyUploadStatus(
  { uploadStatus, form },
  returnedAt = null
) {
  if (uploadStatus === 'lost' || uploadStatus === 'initiated') {
    return { status: uploadStatus }
  }
  if (uploadStatus !== 'pending' && uploadStatus !== 'ready') {
    throw new Error('CDP Uploader returned an unknown upload status')
  }
  const uploadStartedAt =
    form?.uploadStartedAt === ''
      ? returnedAt
      : selectionTime(form?.uploadStartedAt)
  const files = Object.values(form ?? {})
    .flat()
    .filter((field) => typeof field?.fileId === 'string')
    .map((file) => ({
      ...classifyFile(file),
      uploadStartedAt
    }))
  const ready =
    uploadStatus === 'ready' &&
    files.every((file) => file.status !== FileStatus.pending)
  return { status: ready ? 'ready' : 'pending', files }
}
