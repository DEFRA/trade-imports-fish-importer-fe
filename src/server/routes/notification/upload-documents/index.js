import { getUploadFormCspOptions } from '#/server/plugins/content-security-policy.js'
import {
  initiateUploadController,
  removeUploadController,
  saveUploadsController,
  uploadDocumentsController,
  uploadStatusController
} from './controller.js'
import { notificationJourneyGuard } from '../guard.js'

const guard = notificationJourneyGuard({ requiresTransport: true })
const actionGuard = notificationJourneyGuard({
  requiresTransport: true,
  staleFormRedirect: '/notification/upload-documents'
})

export const uploadDocuments = {
  plugin: {
    name: 'upload-documents',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/notification/upload-documents',
          options: {
            ext: { onPostAuth: guard },
            plugins: { blankie: getUploadFormCspOptions() }
          },
          ...uploadDocumentsController
        },
        {
          method: 'POST',
          path: '/notification/upload-documents',
          options: {
            ext: { onPostAuth: guard },
            plugins: { blankie: getUploadFormCspOptions() }
          },
          ...saveUploadsController
        },
        {
          method: 'POST',
          path: '/notification/upload-documents/initiate',
          options: { ext: { onPostAuth: actionGuard } },
          ...initiateUploadController
        },
        {
          method: 'POST',
          path: '/notification/upload-documents/remove/{uploadId}/{fileId?}',
          options: {
            ext: { onPostAuth: actionGuard },
            plugins: { blankie: getUploadFormCspOptions() }
          },
          ...removeUploadController
        },
        {
          method: 'GET',
          path: '/notification/upload-documents/status/{uploadId}',
          options: { ext: { onPostAuth: guard } },
          ...uploadStatusController
        }
      ])
    }
  }
}
