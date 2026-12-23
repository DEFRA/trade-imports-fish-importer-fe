import Joi from 'joi'

import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { transportModes } from '#/server/common/constants/transport-methods.js'
import { organisationOf } from './organisation.js'

const speciesSchema = Joi.object({
  speciesCode: Joi.string().required(),
  commonName: Joi.string().required(),
  netWeightKg: Joi.number().required(),
  scientificName: Joi.string().allow(null).optional()
}).unknown(true)

const commoditySchema = Joi.object({
  commodityCode: Joi.string().required(),
  description: Joi.string().allow(null).optional(),
  species: Joi.array().items(speciesSchema).min(1).required(),
  totalNetWeightKg: Joi.number().required()
}).unknown(true)

const arrivalSchema = Joi.object({
  portOfEntry: Joi.string()
    .pattern(/^[A-Z0-9-]+$/)
    .required(),
  expectedArrivalDate: Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/)
    .required(),
  expectedArrivalTime: Joi.string()
    .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
    .required(),
  expectedArrivalAt: Joi.string().isoDate().strict().required()
}).unknown(true)

const notificationContentSchema = Joi.object({
  transport: Joi.object({
    mode: Joi.string()
      .valid(...transportModes)
      .required()
  })
    .unknown(true)
    .required(),
  arrival: arrivalSchema
})
  .unknown(true)
  .required()

const concurrencyTokenSchema = Joi.number().integer().min(0).strict()
const draftNotificationSchema = Joi.object({
  id: Joi.string().uuid().required(),
  reference: Joi.string()
    .pattern(/^GBN-FIS-\d{2}-[0-9A-Z]{5}$/)
    .required(),
  status: Joi.string().valid('DRAFT').required(),
  organisationId: Joi.string().required(),
  createdBy: Joi.object({
    userId: Joi.string().strict().required(),
    actingAs: Joi.string().valid('IMPORTER', 'AGENT').required()
  }),
  notification: notificationContentSchema.keys({
    countryOfExport: Joi.string()
      .pattern(/^[A-Z]{2}$/)
      .strict(),
    exportRegion: Joi.string().valid('EU', 'REST_OF_WORLD').strict(),
    ched: Joi.object({
      reference: Joi.string().allow('').strict()
    }).unknown(true),
    commodities: Joi.array().items(commoditySchema).allow(null).optional()
  }),
  concurrencyToken: concurrencyTokenSchema,
  createdAt: Joi.string().isoDate().strict().required(),
  updatedAt: Joi.string().isoDate().strict().required()
}).unknown(true)

const contactSchema = Joi.object({
  name: Joi.string().pattern(/\S/),
  email: Joi.string().email()
}).unknown(true)
const submittingContactSchema = contactSchema
  .fork(['name', 'email'], (field) => field.required())
  .required()

const submittedNotificationSchema = draftNotificationSchema.keys({
  status: Joi.string().valid('SUBMITTED').required(),
  submittedAt: Joi.string().isoDate().strict().required(),
  concurrencyToken: concurrencyTokenSchema.required(),
  notification: notificationContentSchema.keys({
    arrival: arrivalSchema.required(),
    countryOfExport: Joi.string()
      .pattern(/^[A-Z]{2}$/)
      .required(),
    exportRegion: Joi.string().valid('EU', 'REST_OF_WORLD').required(),
    ched: Joi.object({ reference: Joi.string().required() })
      .unknown(true)
      .when('exportRegion', { is: 'REST_OF_WORLD', then: Joi.required() }),
    commodities: Joi.array()
      .items(
        commoditySchema.keys({
          totalNetWeightKg: Joi.number().positive(),
          species: Joi.array()
            .items(
              speciesSchema.keys({
                commonName: Joi.string(),
                netWeightKg: Joi.number().strict().positive().required()
              })
            )
            .min(1)
            .required()
        })
      )
      .min(1)
      .required(),
    importer: contactSchema,
    agent: contactSchema,
    declaration: Joi.object({
      optionVersion: Joi.string().required(),
      acceptedByUserId: Joi.string().required(),
      acceptedAt: Joi.string().isoDate().strict().required(),
      statements: Joi.array()
        .items(
          Joi.object({
            code: Joi.string().required(),
            accepted: Joi.boolean().strict().valid(true).required()
          })
        )
        .min(1)
        .unique('code')
        .required()
    }).required()
  })
})

const requestTimeoutMs = 10000
const methods = {
  find: 'GET',
  receipt: 'GET',
  create: 'POST',
  update: 'PATCH',
  submit: 'POST'
}
const submissionProblemSchema = Joi.object({
  status: Joi.number()
    .valid(statusCodes.conflict, statusCodes.unprocessableEntity)
    .strict()
    .required(),
  title: Joi.string().required(),
  errors: Joi.object()
    .pattern(Joi.string().allow(''), Joi.string())
    .when('status', {
      is: statusCodes.unprocessableEntity,
      then: Joi.required()
    })
})
  .unknown(true)
  .required()

export class NotificationSubmissionError extends Error {
  constructor(problem) {
    super(`Notification submission failed with status ${problem.status}`)
    this.name = 'NotificationSubmissionError'
    this.status = problem.status
    this.problem = problem
  }
}

function buildHeaders(request, id, operation, payload) {
  const headers = { accept: 'application/json' }
  const traceHeader = config.get('tracing.header')
  const traceId = request.headers[traceHeader.toLowerCase()]
  if (traceId) {
    headers[traceHeader] = traceId
  }
  if (payload) {
    headers['content-type'] = 'application/json'
  }
  if (operation === 'create') {
    headers['Idempotency-Key'] = id
  }
  if (methods[operation] === 'GET') {
    headers['X-Organisation-Id'] = organisationOf(request)
  }
  return headers
}

function expectedStatuses(operation) {
  return operation === 'create'
    ? [statusCodes.ok, statusCodes.created]
    : [statusCodes.ok]
}

function normalize(value) {
  return value.trim().toLowerCase()
}

function indexUniqueCodes(values, key) {
  const byCode = new Map(values.map((value) => [normalize(value[key]), value]))
  if (byCode.size !== values.length) {
    throw new Error('Returned commodities or species are duplicated')
  }
  return byCode
}

function verifyCommoditySpecies(submitted, returned) {
  const returnedByCode = indexUniqueCodes(returned, 'speciesCode')
  indexUniqueCodes(submitted, 'speciesCode')

  for (const submittedSpecies of submitted) {
    const species = returnedByCode.get(normalize(submittedSpecies.speciesCode))
    if (
      !species ||
      species.commonName !== submittedSpecies.commonName ||
      species.netWeightKg !== submittedSpecies.netWeightKg ||
      (submittedSpecies.scientificName !== undefined &&
        species.scientificName !== submittedSpecies.scientificName)
    ) {
      throw new Error('Returned species do not match submitted list')
    }
  }
}

function verifyCommodities(submitted, returned) {
  if (!Array.isArray(returned) || submitted.length !== returned.length) {
    throw new Error('Returned commodities do not match submitted list')
  }
  indexUniqueCodes(submitted, 'commodityCode')
  const returnedByCode = indexUniqueCodes(returned, 'commodityCode')

  for (const submittedCommodity of submitted) {
    const commodity = returnedByCode.get(
      normalize(submittedCommodity.commodityCode)
    )
    if (
      !commodity ||
      commodity.totalNetWeightKg !== submittedCommodity.totalNetWeightKg ||
      (submittedCommodity.description !== undefined &&
        commodity.description !== submittedCommodity.description) ||
      !Array.isArray(commodity.species) ||
      commodity.species.length !== submittedCommodity.species.length
    ) {
      throw new Error('Returned commodities do not match submitted list')
    }

    verifyCommoditySpecies(submittedCommodity.species, commodity.species)
  }
}

function hasDifferentSubmittedDetails(sentDetails, returnedDetails) {
  if (!sentDetails) {
    return false
  }
  return Object.entries(sentDetails).some(([section, fields]) => {
    // Commodities are verified separately by code, not by position.
    if (section === 'commodities') {
      return false
    }
    const returned = returnedDetails[section]
    if (typeof fields !== 'object' || fields === null) {
      return returned !== fields
    }
    return Object.entries(fields).some(
      ([field, value]) => returned?.[field] !== value
    )
  })
}

function hasDifferentExportDetails(sentDetails, returnedDetails) {
  return (
    sentDetails?.countryOfExport !== undefined &&
    (returnedDetails.exportRegion !==
      (sentDetails.ched ? 'REST_OF_WORLD' : 'EU') ||
      (!sentDetails.ched && returnedDetails.ched !== undefined))
  )
}

function hasDifferentCreator(expected, returned) {
  return (
    expected &&
    (returned?.userId !== expected.userId ||
      returned?.actingAs !== expected.actingAs)
  )
}

function verifyNotification(notification, id, payload) {
  if (notification.id !== id) {
    throw new Error('Notification API returned a different draft identity')
  }
  if (
    payload &&
    (notification.organisationId !== payload.organisationId ||
      hasDifferentCreator(payload.createdBy, notification.createdBy) ||
      hasDifferentSubmittedDetails(
        payload.notification,
        notification.notification
      ) ||
      hasDifferentExportDetails(
        payload.notification,
        notification.notification
      ))
  ) {
    throw new Error(
      'Notification API response does not match the saved details'
    )
  }
  const commodities = payload?.commodities ?? payload?.notification?.commodities
  if (commodities) {
    verifyCommodities(commodities, notification.commodities)
  }
}

function verifySubmittingAgency(notification, { agentName, agentEmail }) {
  const { agent, responsibleParty } = notification.notification
  if (
    agentName !== undefined &&
    (notification.createdBy?.actingAs !== 'AGENT' ||
      agent?.name !== agentName ||
      agent?.email !== agentEmail ||
      responsibleParty !== 'AGENT')
  ) {
    throw new Error(
      'Notification API response does not match the submitting agency'
    )
  }
}

function verifySubmittingImporter(notification, expected) {
  const { importer } = notification.notification
  if (
    expected &&
    (importer?.name !== expected.name || importer?.email !== expected.email)
  ) {
    throw new Error(
      'Notification API response does not match the submitting importer contact'
    )
  }
}

function verifySubmission(notification, id, payload) {
  verifyNotification(notification, id)
  const { declaration } = notification.notification
  const expected = payload.declaration
  const acceptedByCode = new Map(
    declaration.statements.map(({ code, accepted }) => [code, accepted])
  )
  if (
    notification.organisationId !== payload.organisationId ||
    notification.concurrencyToken !== payload.concurrencyToken + 1 ||
    declaration.acceptedByUserId !== payload.acceptedByUserId ||
    declaration.optionVersion !== expected.optionVersion ||
    acceptedByCode.size !== expected.statements.length ||
    expected.statements.some(
      (statement) => acceptedByCode.get(statement.code) !== statement.accepted
    )
  ) {
    throw new Error(
      'Notification API response does not match the submitted declaration'
    )
  }
  verifySubmittingAgency(notification, payload)
  verifySubmittingImporter(notification, payload.importer)
}

function notificationPath(id, operation) {
  if (operation === 'create') {
    return '/notifications'
  }
  const path = `/notifications/${id}`
  if (operation === 'receipt') {
    return `${path}?status=SUBMITTED`
  }
  return operation === 'submit' ? `${path}/submit` : path
}

async function throwResponseError(response, operation) {
  if (
    operation === 'submit' &&
    [statusCodes.conflict, statusCodes.unprocessableEntity].includes(
      response.status
    )
  ) {
    const problem = await submissionProblemSchema.validateAsync(
      await response.json()
    )
    if (problem.status !== response.status) {
      throw new Error(
        'Notification submission problem does not match the HTTP status'
      )
    }
    throw new NotificationSubmissionError(problem)
  }
  await response.body?.cancel()
  const method = methods[operation]
  if (response.status === statusCodes.conflict && method !== 'GET') {
    const error = new Error(
      method === 'POST'
        ? 'The notification could not be created because the idempotency key conflicts with an existing request.'
        : 'You cannot edit this notification right now. Start a new notification or contact support if you need help.',
      method === 'PATCH'
        ? {
            cause: new Error(
              'Notification API PATCH returned 409: the notification status or organisation may conflict with the request'
            )
          }
        : undefined
    )
    error.statusCode = statusCodes.conflict
    throw error
  }
  throw new Error(
    `Notification API ${method} failed with status ${response.status}`
  )
}

function expectsSubmittedNotification(operation, result) {
  return (
    operation === 'submit' ||
    operation === 'receipt' ||
    (operation === 'find' && result?.status === 'SUBMITTED')
  )
}

async function send(request, id, operation, payload) {
  const response = await fetch(
    new URL(notificationPath(id, operation), config.get('notificationApiUrl')),
    {
      method: methods[operation],
      headers: buildHeaders(request, id, operation, payload),
      redirect: 'manual',
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(requestTimeoutMs)
    }
  )

  const isRead = methods[operation] === 'GET'
  if (isRead && response.status === statusCodes.notFound) {
    await response.body?.cancel()
    return null
  }
  if (!expectedStatuses(operation).includes(response.status)) {
    return throwResponseError(response, operation)
  }

  const result = await response.json()
  const expectsSubmission = expectsSubmittedNotification(operation, result)
  const schema = expectsSubmission
    ? submittedNotificationSchema
    : draftNotificationSchema
  const validated = await schema.required().validateAsync(result)
  const notification = expectsSubmission
    ? validated
    : { ...validated, commodities: validated.notification.commodities }
  if (operation === 'submit') {
    verifySubmission(notification, id, payload)
  } else {
    verifyNotification(
      notification,
      id,
      isRead ? { organisationId: organisationOf(request) } : payload
    )
  }
  return notification
}

async function submissionPayload(request, { concurrencyToken, declaration }) {
  const credentials = request.auth?.credentials
  if (
    !['importer', 'importer-agent'].includes(credentials?.role) ||
    typeof credentials.userId !== 'string' ||
    !credentials.userId ||
    typeof credentials.organisationId !== 'string' ||
    !credentials.organisationId
  ) {
    throw new Error(
      'Only a signed-in importer or agent can submit a notification'
    )
  }
  const isAgent = credentials.role === 'importer-agent'
  if (
    isAgent &&
    (typeof credentials.organisationName !== 'string' ||
      !credentials.organisationName.trim())
  ) {
    throw new Error('No signed-in importer agent organisation name')
  }
  const { name, email } = await submittingContactSchema.validateAsync(
    credentials.organisationContact
  )
  return {
    organisationId: credentials.organisationId,
    acceptedByUserId: credentials.userId,
    concurrencyToken,
    declaration,
    ...(isAgent
      ? { agentName: name, agentEmail: email }
      : { importer: { name, email } })
  }
}

export async function verifyRecoveredSubmission(
  request,
  id,
  submission,
  record
) {
  verifySubmission(record, id, await submissionPayload(request, submission))
}

export const notificationsClient = {
  find(request, id) {
    return send(request, id, 'find')
  },
  findSubmitted(request, id) {
    return send(request, id, 'receipt')
  },
  create(request, id, payload) {
    return send(request, id, 'create', payload)
  },
  update(request, id, payload) {
    return send(request, id, 'update', payload)
  },
  async submit(request, id, submission) {
    return send(
      request,
      id,
      'submit',
      await submissionPayload(request, submission)
    )
  }
}
