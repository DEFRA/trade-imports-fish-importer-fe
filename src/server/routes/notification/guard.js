import Boom from '@hapi/boom'
import Joi from 'joi'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { notificationsClient } from '#/server/services/notifications/client.js'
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
const receiptId = Joi.string().uuid({ separator: '-' }).lowercase().required()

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
  { requiresSaved, requiresConsignment }
) {
  if (notification?.status === 'SUBMITTED') {
    return h
      .redirect(confirmationUrl(notification.id))
      .code(statusCodes.seeOther)
      .takeover()
  }
  if (requiresSaved && !notification) {
    request.logger.info('Redirecting request without saved transport details')
    return h
      .redirect('/notification/transport-details')
      .code(statusCodes.seeOther)
      .takeover()
  }
  if (
    requiresConsignment &&
    !hasSavedConsignmentDetails(notification.notification)
  ) {
    request.logger.info('Redirecting request without saved consignment details')
    return h
      .redirect('/notification/consignment-details')
      .code(statusCodes.seeOther)
      .takeover()
  }
  return null
}

async function guardReceipt(request, h) {
  if (!['importer', 'importer-agent'].includes(request.auth.credentials.role)) {
    throw Boom.forbidden()
  }
  const { value: id, error } = receiptId.validate(request.params.journeyId)
  if (error) {
    throw Boom.notFound()
  }
  const notification = await notificationsClient.findSubmitted(request, id)
  if (!notification) {
    throw Boom.notFound()
  }
  request.app.notification = notification
  return h.continue
}

export function notificationJourneyGuard({
  requiresTransport = false,
  requiresConsignment = false,
  validateWithoutDraft = false,
  readSaved = false,
  submittedReceipt = false
} = {}) {
  if (submittedReceipt) {
    return { method: guardReceipt }
  }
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
      const requiresSaved = requiresTransport || requiresConsignment
      if (requiresSaved || readSaved) {
        const notification = await loadSavedDraft(request, draft, {
          allowSubmitted: true
        })
        const redirect = savedNotificationRedirect(request, h, notification, {
          requiresSaved,
          requiresConsignment
        })
        if (redirect) {
          return redirect
        }
        request.app.notification = notification
      }
      if (isStaleForm(request, draft)) {
        request.logger.warn('Rejecting form for an inactive notification')
        return h.redirect(request.path).code(statusCodes.seeOther).takeover()
      }
      return h.continue
    }
  }
}
