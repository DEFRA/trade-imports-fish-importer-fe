import { randomUUID } from 'node:crypto'
import { config } from '#/config/config.js'
import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import { isCredentialFreeHttpUrl } from '#/server/common/helpers/is-credential-free-http-url.js'
import { rejectionMessage, uploadFailedMessage } from './content.js'
import { uploadLimits } from './limits.js'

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
  const { mimeTypes, maxFileSize } = uploadLimits()
  const response = await fetch(initiateUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      redirect,
      s3Bucket: config.get('cdpDocumentsBucket'),
      s3Path: `notifications/${notificationReference}`,
      mimeTypes,
      maxFileSize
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
  if (!isCredentialFreeHttpUrl(statusUrl)) {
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
    return { uploadStatus: UploadStatus.lost }
  }
  if (!response.ok) {
    throw new Error(`CDP Uploader status failed with status ${response.status}`)
  }
  return response.json()
}

// CDP applies the accepted types and size limit sent on initiate, so its file status is final.
function classifyFile(file, limits) {
  const {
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
  } = file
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
    return { ...details, status: FileStatus.accepted }
  }
  if (fileStatus === FileStatus.rejected) {
    // Show the FISB-79 reason for the uploader's error code, never the uploader's own virus message.
    // FISB-56 always shows a reason, so a rejection CDP did not explain counts as a failed upload.
    const reason =
      rejectionMessage(errorCode, limits) ?? errorMessage ?? uploadFailedMessage
    return {
      fileId,
      filename,
      status: FileStatus.rejected,
      errorCode,
      errorMessage: reason,
      // A rejected file stays in quarantine, so its storage location is never saved.
      uploadFile: {
        ...withoutStorageLocation(uploadFile),
        errorMessage: reason
      }
    }
  }
  return { ...details, status: FileStatus.pending }
}

function withoutStorageLocation(file) {
  return Object.fromEntries(
    Object.entries(file).filter(
      ([key]) => key !== 's3Key' && key !== 's3Bucket'
    )
  )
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

export function classifyUploadStatus({ uploadStatus, form }) {
  if (
    uploadStatus === UploadStatus.lost ||
    uploadStatus === UploadStatus.initiated
  ) {
    return { status: uploadStatus }
  }
  if (
    uploadStatus !== UploadStatus.pending &&
    uploadStatus !== UploadStatus.ready
  ) {
    throw new Error('CDP Uploader returned an unknown upload status')
  }
  const uploadStartedAt = selectionTime(form?.uploadStartedAt)
  const limits = uploadLimits()
  const files = Object.values(form ?? {})
    .flat()
    .filter((field) => typeof field?.fileId === 'string')
    .map((file) => ({
      ...classifyFile(file, limits),
      uploadStartedAt
    }))
  const ready =
    uploadStatus === UploadStatus.ready &&
    files.every((file) => file.status !== FileStatus.pending)
  return { status: ready ? UploadStatus.ready : UploadStatus.pending, files }
}
