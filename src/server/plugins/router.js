import inert from '@hapi/inert'

import { home } from '../routes/home/index.js'
import { about } from '../routes/about/index.js'
import { guidance } from '../routes/notification/guidance/index.js'
import { testUserAuth } from '../routes/auth/index.js'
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

      if (config.get('auth.testUserSignInEnabled')) {
        await server.register(testUserAuth)
      }

      // Static assets
      if (!config.get('isProduction') && !config.get('isTest')) {
        await (async () => {
          const createViteServer = (await import('vite')).createServer
          const vite = await createViteServer({
            server: { middlewareMode: true },
            appType: 'custom'
          })

          // Keep assets public so the sign-in page can load CSS and JavaScript.
          // Use Hapi rules because @defra/hapi-connect has no authentication option.
          server.rules((_rules, { path }) =>
            path === '/public/{param*}' ? { auth: false } : undefined
          )

          await server.register({
            plugin: (await import('@defra/hapi-connect')).default,
            options: {
              path: '/public',
              middleware: [vite.middlewares]
            }
          })
        })()
      } else {
        server.register(serveStaticFiles)
      }
    }
  }
}
