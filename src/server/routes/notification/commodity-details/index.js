import {
  commodityDetailsController,
  submitCommodityDetailsController
} from './controller.js'
import { notificationJourneyGuard } from '../guard.js'

export const commodityDetails = {
  plugin: {
    name: 'commodity-details',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/notification/commodity-details',
          options: {
            ext: {
              onPostAuth: notificationJourneyGuard({
                requiresConsignment: true
              })
            }
          },
          ...commodityDetailsController
        },
        {
          method: 'POST',
          path: '/notification/commodity-details',
          options: {
            ext: {
              onPostAuth: notificationJourneyGuard({
                requiresConsignment: true
              })
            }
          },
          ...submitCommodityDetailsController
        }
      ])
    }
  }
}
