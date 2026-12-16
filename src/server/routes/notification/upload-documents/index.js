import { getUploadFormCspOptions } from '#/server/plugins/content-security-policy.js'
import {
  initiateUploadController,
  removeUploadController,
  saveUploadsController,
  uploadDocumentsController,
  uploadStatusController
} from './controller.js'
import { pagePath } from './upload-page.js'
import { notificationJourneyGuard } from '../guard.js'

const guard = notificationJourneyGuard({ requiresCommodities: true })
const actionGuard = notificationJourneyGuard({
  requiresCommodities: true,
  staleFormRedirect: pagePath
})

export const uploadDocuments = {
  plugin: {
    name: 'upload-documents',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: pagePath,
          options: {
            ext: { onPostAuth: guard },
            plugins: { blankie: getUploadFormCspOptions() }
          },
          ...uploadDocumentsController
        },
        {
          method: 'POST',
          path: pagePath,
          options: {
            ext: { onPostAuth: guard },
            plugins: { blankie: getUploadFormCspOptions() }
          },
          ...saveUploadsController
        },
        {
          method: 'POST',
          path: `${pagePath}/initiate`,
          options: { ext: { onPostAuth: actionGuard } },
          ...initiateUploadController
        },
        {
          method: 'POST',
          path: `${pagePath}/remove/{uploadId}/{fileId?}`,
          options: {
            ext: { onPostAuth: actionGuard },
            plugins: { blankie: getUploadFormCspOptions() }
          },
          ...removeUploadController
        },
        {
          method: 'GET',
          path: `${pagePath}/status/{uploadId}`,
          options: { ext: { onPostAuth: guard } },
          ...uploadStatusController
        }
      ])
    }
  }
}
