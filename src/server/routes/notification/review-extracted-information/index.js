import { reviewExtractedInformationController } from './controller.js'
import { notificationJourneyGuard } from '../guard.js'

export const reviewExtractedInformation = {
  plugin: {
    name: 'review-extracted-information',
    register(server) {
      server.route({
        method: 'GET',
        path: '/notification/review-extracted-information',
        options: {
          ext: {
            onPostAuth: notificationJourneyGuard({ requiresTransport: true })
          }
        },
        ...reviewExtractedInformationController
      })
    }
  }
}
