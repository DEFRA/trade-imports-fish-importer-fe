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

function missingPrerequisite(
  notification,
  { requiresConsignment, requiresCommodities }
) {
  if (!notification) {
    return {
      path: '/notification/transport-details',
      message: 'Redirecting request without saved transport details'
    }
  }
  if (
    requiresConsignment &&
    !hasSavedConsignmentDetails(notification.notification)
  ) {
    return {
      path: '/notification/consignment-details',
      message: 'Redirecting request without saved consignment details'
    }
  }
  if (requiresCommodities && !notification.commodities?.length) {
    return {
      path: '/notification/commodity-details',
      message: 'Redirecting request without saved commodities'
    }
  }
  return null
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
        const missing = missingPrerequisite(notification, {
          requiresConsignment,
          requiresCommodities
        })
        if (missing) {
          request.logger.info(missing.message)
          return redirectTo(h, missing.path)
        }
        request.app.notification = notification
      }
      if (
        request.method === 'post' &&
        request.payload?.journeyId !== draft.id
      ) {
        request.logger.warn('Rejecting form for an inactive notification')
        return redirectTo(h, staleFormRedirect ?? request.path)
      }
      return h.continue
    }
  }
}
