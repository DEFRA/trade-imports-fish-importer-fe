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

export const confirmationPath = '/notification/confirmation'

export function confirmationUrl(id) {
  return `${confirmationPath}/${id}`
}

function isStaleForm(request, draft) {
  return request.method === 'post' && request.payload?.journeyId !== draft.id
}

function savedNotificationRedirect(
  request,
  h,
  notification,
  { allowSubmitted, requiresSaved, requiresConsignment, requiresCommodities }
) {
  if (notification?.status === 'SUBMITTED' && !allowSubmitted) {
    return redirectTo(h, confirmationUrl(notification.id))
  }
  if (requiresSaved && !notification) {
    request.logger.info('Redirecting request without saved transport details')
    return redirectTo(h, '/notification/transport-details')
  }
  if (
    requiresConsignment &&
    !hasSavedConsignmentDetails(notification.notification)
  ) {
    request.logger.info('Redirecting request without saved consignment details')
    return redirectTo(h, '/notification/consignment-details')
  }
  if (requiresCommodities && !notification.commodities?.length) {
    request.logger.info('Redirecting request without saved commodities')
    return redirectTo(h, '/notification/commodity-details')
  }
  return null
}

function redirectTo(h, path) {
  return h.redirect(path).code(statusCodes.seeOther).takeover()
}

function withoutDraft(request, h, validateWithoutDraft) {
  if (validateWithoutDraft) {
    return h.continue
  }
  request.logger.info('Redirecting request without a started notification')
  return redirectTo(h, '/notification/guidance')
}

export function notificationJourneyGuard({
  requiresTransport = false,
  requiresConsignment = false,
  requiresCommodities = false,
  validateWithoutDraft = false,
  readSaved = false,
  allowSubmitted = false,
  staleFormRedirect
} = {}) {
  return {
    async method(request, h) {
      const draft = await currentDraft(request)
      request.app.notificationDraft = draft
      if (!draft) {
        return withoutDraft(request, h, validateWithoutDraft)
      }
      const requiresSaved =
        requiresTransport || requiresConsignment || requiresCommodities
      if (requiresSaved || readSaved) {
        const notification = await loadSavedDraft(request, draft, {
          allowSubmitted: true
        })
        const redirect = savedNotificationRedirect(request, h, notification, {
          allowSubmitted,
          requiresSaved,
          requiresConsignment,
          requiresCommodities
        })
        if (redirect) {
          return redirect
        }
        request.app.notification = notification
      }
      if (isStaleForm(request, draft)) {
        request.logger.warn('Rejecting form for an inactive notification')
        return redirectTo(h, staleFormRedirect ?? request.path)
      }
      return h.continue
    }
  }
}
