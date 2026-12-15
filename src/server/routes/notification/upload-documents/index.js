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
          options: { ext: { onPostAuth: guard } },
          ...initiateUploadController
        },
        {
          method: 'POST',
          path: '/notification/upload-documents/remove/{uploadId}/{fileId?}',
          options: {
            ext: { onPostAuth: guard },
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
