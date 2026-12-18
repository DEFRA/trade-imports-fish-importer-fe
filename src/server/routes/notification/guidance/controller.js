import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'

import { config } from '#/config/config.js'
import {
  journeyKey,
  startDraft
} from '#/server/services/notifications/draft-session.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

function startProof(request, journeyId) {
  return createHmac('sha256', config.get('session.cookie.password'))
    .update(
      JSON.stringify(['notification-start', journeyKey(request), journeyId])
    )
    .digest('hex')
}

export const guidanceController = {
  handler(request, h) {
    if (!request.state[config.get('session.cache.name')]?.id) {
      request.yar.touch()
    }
    const journeyId = randomUUID()
    return h.view('notification/guidance/index', {
      pageTitle: 'Submit your seafood import notification',
      heading: 'Submit your seafood import notification',
      journeyId,
      proof: startProof(request, journeyId)
    })
  }
}

export const startGuidanceController = {
  async handler(request, h) {
    const { journeyId, proof } = request.payload
    if (
      !timingSafeEqual(
        Buffer.from(proof, 'hex'),
        Buffer.from(startProof(request, journeyId), 'hex')
      )
    ) {
      request.logger.warn(
        'Rejecting Start from a different notification session'
      )
      return h.redirect('/notification/guidance').code(statusCodes.seeOther)
    }
    if (await startDraft(request, journeyId)) {
      request.yar.touch()
    }
    return h
      .redirect('/notification/transport-details')
      .code(statusCodes.seeOther)
  }
}
