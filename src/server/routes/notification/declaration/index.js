import { config } from '#/config/config.js'
import { confirmationPath, notificationJourneyGuard } from '../guard.js'
import {
  declarationUrl,
  showConfirmation,
  showDeclaration,
  submitDeclaration
} from './controller.js'

export { continueToDeclaration } from './controller.js'

export const declaration = {
  plugin: {
    name: 'declaration',
    register(server) {
      const { version, statementCode, wording, uncheckedMessage } = config.get(
        'notificationSubmission'
      )
      if (
        ![version, statementCode, wording, uncheckedMessage].every((value) =>
          value.trim()
        )
      ) {
        throw new Error(
          'Notification submission requires approved declaration wording, validation message, version and statement code'
        )
      }

      const options = {
        ext: { onPostAuth: notificationJourneyGuard() }
      }
      server.route([
        {
          method: 'GET',
          path: declarationUrl,
          options,
          handler: showDeclaration
        },
        {
          method: 'POST',
          path: declarationUrl,
          options,
          handler: submitDeclaration
        },
        {
          method: 'GET',
          path: `${confirmationPath}/{journeyId}`,
          options: {
            ext: {
              onPostAuth: notificationJourneyGuard({
                readSaved: true,
                allowSubmitted: true
              })
            }
          },
          handler: showConfirmation
        }
      ])

      server.ext('onPreResponse', (request, h) => {
        if (request.app.notificationDraft && !request.response.isBoom) {
          request.response.header('Cache-Control', 'no-store')
        }
        return h.continue
      })
    }
  }
}
