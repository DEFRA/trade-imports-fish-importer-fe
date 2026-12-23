import {
  createAll,
  Button,
  Checkboxes,
  ErrorSummary,
  FileUpload,
  NotificationBanner,
  Radios,
  SkipLink
} from 'govuk-frontend'
import chedReference from './ched-reference.js'
import cookies from './cookies.js'
import { initCommodityDetails } from './commodity-details/index.js'
import { initUploadDocuments } from './upload-documents.js'
import { initReceipt } from './receipt.js'

cookies.init()
chedReference.init()

createAll(Button)
createAll(Checkboxes)
createAll(ErrorSummary)
// The enhanced file picker copies the input's description when it is created.
initUploadDocuments(
  (scope) => createAll(FileUpload, undefined, { scope }),
  (summary) => new ErrorSummary(summary)
)
createAll(FileUpload)
createAll(NotificationBanner)
createAll(Radios)
createAll(SkipLink)
initCommodityDetails()
initReceipt()
