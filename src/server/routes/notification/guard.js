import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  currentDraft,
  loadSavedDraft
} from '#/server/services/notifications/draft-session.js'
import { findCountry, isRestOfWorld } from './consignment-details/countries.js'

function hasSavedConsignmentDetails({ arrival, countryOfExport, ched }) {
  const country = findCountry(countryOfExport)
  return Boolean(
    arrival && country && (!isRestOfWorld(country) || ched?.reference?.trim())
  )
}

function withoutDraft(request, h, validateWithoutDraft) {
  if (validateWithoutDraft) {
    return h.continue
  }
  request.logger.info('Redirecting request without a started notification')
  return h
    .redirect('/notification/guidance')
    .code(statusCodes.seeOther)
    .takeover()
}

export function notificationJourneyGuard({
  requiresTransport = false,
  requiresConsignment = false,
  requiresCommodities = false,
  validateWithoutDraft = false,
  staleFormRedirect
} = {}) {
  const requiresSavedDraft =
    requiresTransport || requiresConsignment || requiresCommodities
  return {
    async method(request, h) {
      const draft = await currentDraft(request)
      request.app.notificationDraft = draft
      if (!draft) {
        return withoutDraft(request, h, validateWithoutDraft)
      }
      if (requiresSavedDraft) {
        const notification = await loadSavedDraft(request, draft)
        if (!notification) {
          request.logger.info(
            'Redirecting request without saved transport details'
          )
          return h
            .redirect('/notification/transport-details')
            .code(statusCodes.seeOther)
            .takeover()
        }
        if (
          requiresConsignment &&
          !hasSavedConsignmentDetails(notification.notification)
        ) {
          request.logger.info(
            'Redirecting request without saved consignment details'
          )
          return h
            .redirect('/notification/consignment-details')
            .code(statusCodes.seeOther)
            .takeover()
        }
        if (requiresCommodities && !notification.commodities?.length) {
          request.logger.info('Redirecting request without saved commodities')
          return h
            .redirect('/notification/commodity-details')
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
        return h
          .redirect(staleFormRedirect ?? request.path)
          .code(statusCodes.seeOther)
          .takeover()
      }
      return h.continue
    }
  }
}
