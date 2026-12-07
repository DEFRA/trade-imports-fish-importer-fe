import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  currentDraft,
  loadSavedDraft
} from '#/server/services/notifications/draft-session.js'

export const confirmationPath = '/notification/confirmation'

export function confirmationUrl(id) {
  return `${confirmationPath}/${id}`
}

export function notificationJourneyGuard({
  requiresTransport = false,
  validateWithoutDraft = false,
  readSaved = false,
  allowSubmitted = false
} = {}) {
  return {
    async method(request, h) {
      const draft = await currentDraft(request)
      request.app.notificationDraft = draft
      if (!draft) {
        if (validateWithoutDraft) {
          return h.continue
        }
        request.logger.info(
          'Redirecting request without a started notification'
        )
        return h
          .redirect('/notification/guidance')
          .code(statusCodes.seeOther)
          .takeover()
      }
      const submissionEnabled = config.get('notificationSubmission.enabled')
      if (requiresTransport || (submissionEnabled && readSaved)) {
        const notification = await loadSavedDraft(request, draft, {
          allowSubmitted: submissionEnabled
        })
        if (notification?.status === 'SUBMITTED' && !allowSubmitted) {
          return h
            .redirect(confirmationUrl(notification.id))
            .code(statusCodes.seeOther)
            .takeover()
        }
        if (requiresTransport && !notification) {
          request.logger.info(
            'Redirecting request without saved transport details'
          )
          return h
            .redirect('/notification/transport-details')
            .code(statusCodes.seeOther)
            .takeover()
        }
        request.app.notification = notification
      }
      if (
        request.method === 'post' &&
        request.payload?.journeyId !== draft.id
      ) {
        request.logger.warn('Rejecting form for an inactive notification')
        return h.redirect(request.path).code(statusCodes.seeOther).takeover()
      }
      return h.continue
    }
  }
}
