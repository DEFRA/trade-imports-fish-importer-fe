import {
  documentPlaceholderController,
  reviewExtractedInformationController
} from './controller.js'
import { continueToDeclaration } from '../declaration/index.js'
import { notificationJourneyGuard } from '../guard.js'

export const reviewExtractedInformation = {
  plugin: {
    name: 'review-extracted-information',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/notification/review-extracted-information',
          options: {
            ext: {
              onPostAuth: notificationJourneyGuard({ requiresTransport: true })
            }
          },
          ...reviewExtractedInformationController
        },
        {
          method: 'POST',
          path: '/notification/review-extracted-information',
          options: {
            ext: {
              onPostAuth: notificationJourneyGuard({ requiresTransport: true })
            }
          },
          handler: continueToDeclaration
        },
        {
          method: 'GET',
          path: '/notification/review-extracted-information/documents/{recordId}',
          options: {
            ext: {
              onPostAuth: notificationJourneyGuard({ requiresTransport: true })
            }
          },
          ...documentPlaceholderController
        }
      ])
    }
  }
}
