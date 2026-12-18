import Boom from '@hapi/boom'
import Joi from 'joi'

import { authController } from './controller.js'
import { config } from '#/config/config.js'
import { isSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'

const maxReturnToLength = 2000

const signInQuery = Joi.object({
  returnTo: Joi.string()
    .max(maxReturnToLength)
    .custom((value, helpers) =>
      isSafeRedirect(value) ? value : helpers.error('any.invalid')
    )
    .default('/')
})

function validateSignIn(request, h) {
  // Bell redirects before Hapi's normal query validation runs.
  if (signInQuery.validate(request.query).error) {
    throw Boom.badRequest()
  }
  return h.continue
}

export const authRoutes = {
  plugin: {
    name: 'auth-routes',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/auth/sign-in',
          options: {
            auth: 'defra-id',
            ext: { onPreAuth: { method: validateSignIn } }
          },
          handler: (_request, h) => h.redirect('/')
        },
        {
          method: 'GET',
          path: '/auth/sign-in-oidc',
          options: {
            auth: { strategy: 'defra-id', mode: 'try' },
            ext: { onPreAuth: { method: authController.checkSignInResponse } }
          },
          handler: authController.signInOidc
        },
        {
          method: 'POST',
          path: '/auth/sign-out',
          options: {
            auth: 'session',
            validate: { payload: Joi.object({}) }
          },
          handler: authController.signOut
        },
        {
          method: 'GET',
          path: '/auth/sign-out-oidc',
          options: { auth: false },
          handler: authController.signOutOidc
        }
      ])

      if (['local', 'dev', 'test'].includes(config.get('cdpEnvironment'))) {
        server.route({
          method: 'GET',
          path: '/dev/identity',
          options: { auth: 'session' },
          handler: authController.identity
        })
      }
    }
  }
}
