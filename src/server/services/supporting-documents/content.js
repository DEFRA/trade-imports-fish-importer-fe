export const virusRejectionMessage =
  'This file could not be uploaded. Try a different file, or contact us if this keeps happening'

export const uploadFailedMessage =
  'The selected file could not be uploaded – try again'

export const clearFailedFilesMessage =
  'Remove or replace each failed file before continuing'

export const uploadsUnavailableMessage =
  'Uploads are not available at the moment. Try again later.'

export function selectionLimitMessage(limit) {
  return `Select no more than ${limit} ${limit === 1 ? 'file' : 'files'} at a time`
}

export function rejectionMessage(errorCode, { sizeLabel, formatLabel }) {
  switch (errorCode) {
    case 'FILE_VIRUS':
      return virusRejectionMessage
    case 'FILE_EMPTY':
      return 'The selected file is empty'
    case 'FILE_TOO_LARGE':
      return `The selected file must be smaller than ${sizeLabel}`
    case 'FILE_INVALID_TYPE':
      return `The selected file must be a ${formatLabel}`
    case 'FILE_UPLOAD_FAILED':
      return uploadFailedMessage
    case 'FILE_DOWNLOAD_FAILED':
      return 'The selected file could not be downloaded'
    default:
      return undefined
  }
}
