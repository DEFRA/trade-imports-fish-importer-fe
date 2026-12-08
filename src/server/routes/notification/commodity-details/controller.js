import { getCommodities } from '#/server/services/reference-data/commodities.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { saveCommodities } from '#/server/services/notifications/draft-session.js'
import { reviewReturnContext } from '../review-extracted-information/review-return.js'
import {
  resolveCommoditySelections,
  validateSubmittedCommodities
} from './validation.js'

// Temporary: change to /upload-documents once the upload page exists.
export const commodityDetailsNextPageUrl =
  '/notification/review-extracted-information'

function renderReferenceDataUnavailable(h, logger, error) {
  logger.error({ err: error }, 'Reference data unavailable')
  return h
    .view('error/index', {
      pageTitle: 'Commodity service unavailable',
      heading: 'Commodity service unavailable',
      message: 'Try again later.'
    })
    .code(statusCodes.serviceUnavailable)
}

function renderCommodityDetailsForm(h, referenceData, notification, review) {
  return h.view('notification/commodity-details/index', {
    pageTitle: 'Tell us about the seafood you are importing',
    journeyId: notification.id,
    review,
    referenceData: JSON.stringify(referenceData),
    savedCommodities: JSON.stringify(
      notification.notification.commodities ?? []
    )
  })
}

async function saveSubmittedCommodities(request) {
  const submitted = validateSubmittedCommodities(request.payload)
  const referenceData = await getCommodities(request.logger)
  const commodities = resolveCommoditySelections(submitted, referenceData)
  await saveCommodities(request, commodities, request.app.notification)
}

function describeCommoditySaveError(error) {
  if (error.statusCode === statusCodes.badRequest) {
    return {
      statusCode: statusCodes.badRequest,
      message: 'Check the commodity details and try again.'
    }
  }
  if (error.statusCode === statusCodes.conflict) {
    return { statusCode: statusCodes.conflict, message: error.message }
  }
  return {
    statusCode: statusCodes.internalServerError,
    message:
      'We could not confirm that your commodity details were saved. Try again later.'
  }
}

function respondWithCommoditySaveError(h, logger, error) {
  logger.error({ err: error }, 'Failed to save commodities')
  const { statusCode, message } = describeCommoditySaveError(error)
  return h.response({ message }).type('application/json').code(statusCode)
}

export const commodityDetailsController = {
  async handler(request, h) {
    let referenceData
    try {
      referenceData = await getCommodities(request.logger)
    } catch (error) {
      return renderReferenceDataUnavailable(h, request.logger, error)
    }

    return renderCommodityDetailsForm(
      h,
      referenceData,
      request.app.notification,
      reviewReturnContext(request.query.from, request.query.page)
    )
  }
}

export const submitCommodityDetailsController = {
  async handler(request, h) {
    try {
      await saveSubmittedCommodities(request)
      const review = reviewReturnContext(
        request.payload.from,
        request.payload.reviewPage
      )
      return h
        .response({
          success: true,
          redirectUrl: review?.reviewUrl ?? commodityDetailsNextPageUrl
        })
        .type('application/json')
        .code(statusCodes.ok)
    } catch (error) {
      return respondWithCommoditySaveError(h, request.logger, error)
    }
  }
}
