import {
  createAll,
  Button,
  Checkboxes,
  ErrorSummary,
  FileUpload,
  Radios,
  SkipLink
} from 'govuk-frontend'
import chedReference from './ched-reference.js'
import cookies from './cookies.js'
import { initCommodityDetails } from './commodity-details/index.js'
import { initUploadDocuments } from './upload-documents.js'

cookies.init()
chedReference.init()

createAll(Button)
createAll(Checkboxes)
createAll(ErrorSummary)
createAll(FileUpload)
createAll(Radios)
createAll(SkipLink)
initCommodityDetails()
initUploadDocuments()
