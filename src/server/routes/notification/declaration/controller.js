import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import Boom from '@hapi/boom'
import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  NotificationSubmissionError,
  notificationsClient,
  verifyRecoveredSubmission
} from '#/server/services/notifications/client.js'
import { loadSavedDraft } from '#/server/services/notifications/draft-session.js'
import { confirmationUrl } from '../guard.js'

export const declarationUrl = '/notification/declaration'
const summaryUrl = '/notification/review-extracted-information'
const exportCountryUrl = '/notification/consignment-details#country-of-export'
const handoffKey = 'notificationDeclarationHandoff'
const failureKey = 'notificationDeclarationFailure'
const heading = 'Confirm your notification'
const declarationVersion = 'v1'
const statementCode = 'IMPORT_NOTIFICATION_DECLARATION'
const wording = [
  'I confirm that, to the best of my knowledge, the information provided in this notification is complete and accurate and that I have provided all documentation required for this consignment under the applicable UK illegal, unreported and unregulated (IUU) fishing legislation.',
  'This includes the relevant catch certificate and where required any processing statement, non-manipulation document or other supporting documentation.',
  'I understand that I may be required to provide further information or evidence to the competent authority and that failure to provide the required documentation, or providing false or misleading information, may result in the consignment being held or refused and may lead to enforcement action.'
]
const changedError =
  'The notification or declaration has changed. Check it and confirm the declaration again.'
const uncertainOutcome =
  'We could not check whether your notification was submitted. Try again to check or complete the same notification.'
const correctionPages = new Map([
  [
    'transport',
    {
      text: 'Check how the consignment is being transported',
      href: '/notification/transport-details'
    }
  ],
  [
    'arrival',
    {
      text: 'Check the port of entry and expected arrival',
      href: '/notification/consignment-details'
    }
  ],
  [
    'countryOfExport',
    {
      text: 'Check the country of export',
      href: exportCountryUrl
    }
  ],
  [
    'exportRegion',
    {
      text: 'Check the country of export',
      href: exportCountryUrl
    }
  ],
  [
    'ched',
    {
      text: 'Check the country of export and CHED reference',
      href: exportCountryUrl
    }
  ],
  [
    'commodities',
    {
      text: 'Check the commodity codes, species and net weights',
      href: '/notification/commodity-details'
    }
  ]
])

function requireImporterOrAgent(request) {
  if (!['importer', 'importer-agent'].includes(request.auth.credentials.role)) {
    throw Boom.forbidden()
  }
}

export function continueToDeclaration(request, h) {
  requireImporterOrAgent(request)
  const page = Number(request.query.page)
  request.yar.set(handoffKey, {
    id: request.app.notification.id,
    page: Number.isSafeInteger(page) && page > 0 ? page : null
  })
  return h.redirect(declarationUrl).code(statusCodes.seeOther)
}

function declarationProof(request, notification) {
  if (!Number.isSafeInteger(notification.concurrencyToken)) {
    throw new TypeError(
      'The saved notification has no valid version for declaration'
    )
  }
  return createHmac('sha256', config.get('session.cookie.password'))
    .update(
      JSON.stringify([
        'notification-declaration',
        request.yar.id,
        request.auth.credentials.userId,
        notification.id,
        notification.concurrencyToken,
        declarationVersion,
        statementCode,
        wording
      ])
    )
    .digest('hex')
}

function renderDeclaration(
  h,
  handoff,
  { checked = false, error, issues = [], proof, status = statusCodes.ok } = {}
) {
  const errorList = error ? [{ text: error, href: '#confirmation' }] : issues
  const showForm = status !== statusCodes.unprocessableEntity
  return h
    .view('notification/declaration/index', {
      pageTitle: errorList.length ? `Error: ${heading}` : heading,
      heading,
      journeyId: handoff.id,
      backUrl: handoff.page ? `${summaryUrl}?page=${handoff.page}` : summaryUrl,
      wording,
      proof,
      checked,
      error,
      errorList,
      showForm
    })
    .code(status)
}

function failureUrl(failure) {
  return `${declarationUrl}?result=${failure.result}`
}

function redirectWithFailure(request, h, notification, state) {
  const failure = {
    ...state,
    id: notification.id,
    concurrencyToken: notification.concurrencyToken,
    userId: request.auth.credentials.userId,
    proof: declarationProof(request, notification),
    result: randomUUID()
  }
  request.yar.set(failureKey, failure)
  return h.redirect(failureUrl(failure)).code(statusCodes.seeOther)
}

function requestedFailure(request, draft) {
  const failure = request.yar.get(failureKey)
  if (
    failure?.id === draft.id &&
    failure.userId === request.auth.credentials.userId &&
    (request.method === 'get'
      ? request.query.result === failure.result
      : failure.checked && request.payload?.proof === failure.proof)
  ) {
    return failure
  }
  return null
}

function canRetryAfterReadFailure(request, draft, handoff, failure) {
  return (
    handoff?.id === draft.id &&
    failure?.checked &&
    failure.proof === declarationProof(request, failure)
  )
}

async function withHandoff(request, h, handler) {
  requireImporterOrAgent(request)
  const draft = request.app.notificationDraft
  const handoff = request.yar.get(handoffKey)
  const failure = requestedFailure(request, draft)

  let notification
  try {
    notification = await loadSavedDraft(request, draft, {
      allowSubmitted: true
    })
  } catch (error) {
    if (!canRetryAfterReadFailure(request, draft, handoff, failure)) {
      throw error
    }
    request.logger.warn(
      { err: error },
      'Could not verify notification status before retry'
    )
    return request.method === 'post'
      ? h.redirect(failureUrl(failure)).code(statusCodes.seeOther)
      : renderDeclaration(h, handoff, {
          ...failure,
          issues: [{ text: uncertainOutcome }]
        })
  }
  if (notification?.status === 'SUBMITTED') {
    return redirectToConfirmation(h, notification.id)
  }
  if (!notification) {
    request.logger.info('Declaration requires a saved notification')
    return h
      .redirect('/notification/transport-details')
      .code(statusCodes.seeOther)
  }
  if (handoff?.id !== notification.id) {
    request.logger.info(
      'Declaration requires continuing from Extraction Summary'
    )
    return h.redirect(summaryUrl).code(statusCodes.seeOther)
  }
  if (
    request.auth.credentials.role === 'importer-agent' &&
    notification.createdBy?.actingAs !== 'AGENT'
  ) {
    request.logger.info(
      'Draft was not recorded as created by an importer agent'
    )
    const agentFailure = {
      status: statusCodes.unprocessableEntity,
      issues: [
        {
          text: 'This draft cannot be submitted by an importer agent. Start a new notification.',
          href: '/notification/guidance'
        }
      ]
    }
    return request.method === 'post'
      ? redirectWithFailure(request, h, notification, agentFailure)
      : renderDeclaration(h, handoff, agentFailure)
  }
  return handler(handoff, notification, failure)
}

export function showDeclaration(request, h) {
  return withHandoff(request, h, (handoff, notification, failure) => {
    const proof = declarationProof(request, notification)
    if (failure && proof !== failure.proof) {
      return renderDeclaration(h, handoff, {
        proof,
        error: changedError,
        status: statusCodes.conflict
      })
    }
    return renderDeclaration(h, handoff, { ...failure, proof })
  })
}

function changedDeclaration(request, h, notification) {
  request.logger.info(
    'Declaration must be confirmed again for the current version'
  )
  return redirectWithFailure(request, h, notification, {
    error: changedError,
    status: statusCodes.conflict
  })
}

function redirectToConfirmation(h, id) {
  return h.redirect(confirmationUrl(id)).code(statusCodes.seeOther)
}

function confirmSubmission(h, notification, submitted) {
  if (submitted.reference !== notification.reference) {
    throw new Error('Notification reference changed during submission')
  }
  return redirectToConfirmation(h, submitted.id)
}

function retrySubmission(request, h, notification, notice) {
  return redirectWithFailure(request, h, notification, {
    checked: true,
    issues: [{ text: notice }],
    status: statusCodes.serviceUnavailable
  })
}

async function recoverSubmission(request, h, notification, submission, error) {
  request.logger.warn(
    { err: error },
    'Notification submission did not return success'
  )
  let current
  try {
    current = await loadSavedDraft(request, request.app.notificationDraft, {
      allowSubmitted: true
    })
    if (!current) {
      throw new Error(
        'The saved notification could not be found during submission recovery'
      )
    }
  } catch (readError) {
    request.logger.warn(
      { err: readError },
      'Could not verify notification submission outcome'
    )
    return retrySubmission(request, h, notification, uncertainOutcome)
  }
  if (current.status === 'SUBMITTED') {
    verifyRecoveredSubmission(request, notification.id, submission, current)
    return confirmSubmission(h, notification, current)
  }
  if (current.concurrencyToken !== notification.concurrencyToken) {
    return changedDeclaration(request, h, current)
  }
  return retrySubmission(
    request,
    h,
    notification,
    'We could not submit your notification. Your answers are still saved. Try again.'
  )
}

function unreadyDraft(request, h, notification, errors) {
  request.logger.info('Notification did not pass submission validation')
  const issues = new Map()
  for (const path of Object.keys(errors)) {
    const section = path.startsWith('/notification/')
      ? path.split('/')[2]
      : null
    const issue = correctionPages.get(section) ?? {
      text: 'Check the other details in your notification'
    }
    issues.set(issue.text, issue)
  }
  return redirectWithFailure(request, h, notification, {
    issues: [
      {
        text: 'Your notification has not been submitted. Your answers are still saved.'
      },
      ...issues.values()
    ],
    status: statusCodes.unprocessableEntity
  })
}

export function submitDeclaration(request, h) {
  return withHandoff(request, h, async (_handoff, notification) => {
    if (request.payload.confirmation !== 'yes') {
      return redirectWithFailure(request, h, notification, {
        error: 'Confirm the declaration before continuing',
        status: statusCodes.badRequest
      })
    }

    const submittedProof = request.payload.proof
    if (
      typeof submittedProof !== 'string' ||
      !/^[a-f0-9]{64}$/.test(submittedProof) ||
      !timingSafeEqual(
        Buffer.from(submittedProof, 'hex'),
        Buffer.from(declarationProof(request, notification), 'hex')
      )
    ) {
      return changedDeclaration(request, h, notification)
    }

    const submission = {
      concurrencyToken: notification.concurrencyToken,
      declaration: {
        optionVersion: declarationVersion,
        statements: [{ code: statementCode, accepted: true }]
      }
    }
    let submitted
    try {
      submitted = await notificationsClient.submit(
        request,
        notification.id,
        submission
      )
    } catch (error) {
      if (
        error instanceof NotificationSubmissionError &&
        error.status === statusCodes.unprocessableEntity
      ) {
        return unreadyDraft(request, h, notification, error.problem.errors)
      }
      return recoverSubmission(request, h, notification, submission, error)
    }
    return confirmSubmission(h, notification, submitted)
  })
}

export function showConfirmation(request, h) {
  requireImporterOrAgent(request)
  const notification = request.app.notification
  if (
    notification?.id !== request.params.journeyId ||
    notification.status !== 'SUBMITTED'
  ) {
    throw Boom.notFound()
  }
  return h.view('notification/declaration/confirmation', {
    pageTitle: 'Import notification submitted',
    reference: notification.reference
  })
}
