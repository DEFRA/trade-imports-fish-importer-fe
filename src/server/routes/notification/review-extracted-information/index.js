import {
  declarationPlaceholderController,
  documentPlaceholderController,
  reviewExtractedInformationController,
  submitReviewExtractedInformationController
} from './controller.js'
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
          ...submitReviewExtractedInformationController
        },
        {
          method: 'GET',
          path: '/notification/next-step',
          options: {
            ext: {
              onPostAuth: notificationJourneyGuard({ requiresTransport: true })
            }
          },
          ...declarationPlaceholderController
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
