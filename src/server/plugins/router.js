import { finished } from 'node:stream/promises'
import inert from '@hapi/inert'

import { home } from '../routes/home/index.js'
import { about } from '../routes/about/index.js'
import { guidance } from '../routes/notification/guidance/index.js'
import { consignmentDetails } from '../routes/notification/consignment-details/index.js'
import { declaration } from '../routes/notification/declaration/index.js'
import { health } from '../routes/health/index.js'
import { cookies } from '../routes/cookies/controller.js'
import { serveStaticFiles } from './serve-static-files.js'
import { config } from '#/config/config.js'
import { transportDetails } from '../routes/notification/transport-details/index.js'
import { commodityDetails } from '../routes/notification/commodity-details/index.js'
import { uploadDocuments } from '../routes/notification/upload-documents/index.js'
import { reviewExtractedInformation } from '../routes/notification/review-extracted-information/index.js'
import { authRoutes } from '#/server/routes/auth/index.js'
import { account } from '#/server/routes/account/index.js'

const VITE_PATH = '/public'

export const router = {
  plugin: {
    name: 'router',
    async register(server) {
      await server.register([inert])
      // Health-check route. Used by platform to check if service is running, do not remove!
      await server.register([health])
      // Cookie consent & policy page
      await server.register([cookies])

      // Application specific routes, add your own routes here
      await server.register([
        account,
        authRoutes,
        home,
        about,
        guidance,
        transportDetails,
        consignmentDetails,
        commodityDetails,
        uploadDocuments,
        reviewExtractedInformation,
        declaration
      ])

      // Static assets
      if (!config.get('isProduction') && !config.get('isTest')) {
        await (async () => {
          const createViteServer = (await import('vite')).createServer
          const vite = await createViteServer({
            server: { middlewareMode: true },
            appType: 'custom'
          })

          // onRequest runs before routing and auth, so dev assets need no route
          server.ext('onRequest', async (request, h) => {
            if (!request.path.startsWith(`${VITE_PATH}/`)) {
              return h.continue
            }

            const { req, res } = request.raw
            const originalUrl = req.url
            req.url = originalUrl.slice(VITE_PATH.length)

            const passedThrough = new Promise((resolve, reject) => {
              vite.middlewares(req, res, (err) =>
                err ? reject(err) : resolve(true)
              )
            })

            try {
              if (await Promise.race([finished(res), passedThrough])) {
                return h.continue
              }
            } catch (err) {
              // Surface Vite transform failures instead of a missing asset
              request.logger.error({ err }, 'Vite middleware error')
              throw err
            } finally {
              req.url = originalUrl
            }

            return h.abandon
          })
        })()
      } else {
        server.register(serveStaticFiles)
      }
    }
  }
}
