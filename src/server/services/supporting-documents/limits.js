import { config, uploadFormats } from '#/config/config.js'

const formatList = new Intl.ListFormat('en-GB', { type: 'disjunction' })

export function uploadLimits() {
  const maxFileSize = config.get('cdpUploaderMaxFileSize')
  const mimeTypes = config.get('cdpUploaderMimeTypes')
  const extensions = mimeTypes.flatMap((type) => uploadFormats[type].extensions)
  const formatNames = mimeTypes.map((type) => uploadFormats[type].name)
  return {
    mimeTypes,
    extensions,
    formatLabel: formatList.format(formatNames),
    maxFileSize,
    sizeLabel:
      maxFileSize % 1000000 === 0
        ? `${maxFileSize / 1000000}MB`
        : `${Math.ceil(maxFileSize / 1000)}KB`,
    maxFiles: config.get('uploadMaxFilesPerSelection')
  }
}
