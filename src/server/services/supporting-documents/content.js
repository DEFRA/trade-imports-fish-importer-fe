import { UploaderErrorCode } from '#/server/common/constants/uploader-error-code.js'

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
    case UploaderErrorCode.virus:
      return virusRejectionMessage
    case UploaderErrorCode.empty:
      return 'The selected file is empty'
    case UploaderErrorCode.tooLarge:
      return `The selected file must be smaller than ${sizeLabel}`
    case UploaderErrorCode.invalidType:
      return `The selected file must be a ${formatLabel}`
    case UploaderErrorCode.uploadFailed:
      return uploadFailedMessage
    case UploaderErrorCode.downloadFailed:
      return 'The selected file could not be downloaded'
    default:
      return undefined
  }
}
