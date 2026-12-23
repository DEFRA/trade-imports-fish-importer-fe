import { authController } from '#/server/routes/auth/controller.js'
import { AUTH_STRATEGIES } from '#/server/common/constants/auth-strategies.js'

export const authRoutes = {
  plugin: {
    name: 'auth-routes',
    dependencies: ['auth'],
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/auth/sign-in',
          options: {
            auth: AUTH_STRATEGIES.DEFRA_ID
          },
          handler: authController.signIn
        },
        {
          method: 'GET',
          path: '/auth/sign-in-oidc',
          options: {
            auth: {
              strategy: AUTH_STRATEGIES.DEFRA_ID,
              mode: 'try'
            }
          },
          handler: authController.signInOidc
        },
        {
          method: 'POST',
          path: '/auth/sign-out',
          options: {
            auth: {
              strategy: AUTH_STRATEGIES.SESSION,
              mode: 'try'
            }
          },
          handler: authController.signOut
        },
        {
          method: 'GET',
          path: '/auth/sign-out-oidc',
          options: {
            auth: {
              strategy: AUTH_STRATEGIES.SESSION,
              mode: 'try'
            }
          },
          handler: authController.signOutOidc
        },
        {
          method: 'GET',
          path: '/auth/organisation',
          options: {
            auth: AUTH_STRATEGIES.DEFRA_ID
          },
          handler: authController.organisation
        }
      ])
    }
  }
}
