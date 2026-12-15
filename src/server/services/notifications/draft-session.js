import { notificationsClient } from './client.js'

const sessionKey = 'notificationDraft'
const startedKey = 'notificationStartedJourneys'

function organisationOf(request) {
  const organisationId = request.auth?.credentials?.organisationId
  if (typeof organisationId !== 'string' || !organisationId) {
    throw new Error('No signed-in importer organisation')
  }
  return organisationId
}

async function journeyStore(request) {
  const store = request.server.app.notificationJourneyStore
  const legacy = request.yar.get(sessionKey)
  if (legacy) {
    await store.initialize(
      request.yar.id,
      legacy,
      request.yar.get(startedKey) ?? []
    )
  }
  return store
}

// Ignore drafts started under another organisation, e.g. after a different user signs in.
export async function currentDraft(request) {
  const draft = await (await journeyStore(request)).get(request.yar.id)
  return draft?.organisationId === organisationOf(request) ? draft : null
}

export async function startDraft(request, id) {
  return (await journeyStore(request)).start(
    request.yar.id,
    id,
    organisationOf(request)
  )
}

async function remember(request, notification) {
  await request.server.app.savedNotificationDrafts.set(notification.id, {
    reference: notification.reference,
    organisationId: notification.organisationId
  })
}

function verifyDraftReference(notification, draft, saved) {
  if (
    (draft.reference && notification.reference !== draft.reference) ||
    (saved &&
      (notification.reference !== saved.reference ||
        notification.organisationId !== saved.organisationId))
  ) {
    throw new Error('Draft reference has unexpectedly changed')
  }
}

async function findDraft(request, draft, { allowSubmitted = false } = {}) {
  const saved = await request.server.app.savedNotificationDrafts.get(draft.id)
  const notification = await notificationsClient.find(request, draft.id)
  if (!notification) {
    if (draft.saved || saved) {
      throw new Error('The saved notification draft could not be found')
    }
    return null
  }
  if (notification.organisationId !== organisationOf(request)) {
    throw new Error(
      'Draft does not belong to the current importer organisation'
    )
  }
  if (!allowSubmitted && notification.status === 'SUBMITTED') {
    throw new Error('A submitted notification is not an editable draft')
  }
  verifyDraftReference(notification, draft, saved)
  return notification
}

export async function loadDraft(request, draft, options) {
  draft ??= await currentDraft(request)
  if (!draft) {
    throw new Error('No active notification journey')
  }
  const notification = await findDraft(request, draft, options)
  if (notification) {
    await remember(request, notification)
  }
  return notification
}

export async function loadSavedDraft(request, draft, options) {
  draft ??= await currentDraft(request)
  return draft ? loadDraft(request, draft, options) : null
}

function createDraft(request, draft, payload) {
  const credentials = request.auth?.credentials
  if (credentials?.role === 'importer-agent') {
    if (typeof credentials.userId !== 'string' || !credentials.userId.trim()) {
      throw new Error('No signed-in importer agent user ID')
    }
    payload.createdBy = { userId: credentials.userId, actingAs: 'AGENT' }
  }
  return notificationsClient.create(request, draft.id, payload)
}

export async function saveDraft(request, mode, draft, existing) {
  draft ??= await currentDraft(request)
  if (!draft) {
    throw new Error('No active notification journey')
  }
  if (existing === undefined) {
    // Recover a committed first save even when its response was lost.
    existing = await findDraft(request, draft)
    if (existing) {
      await remember(request, existing)
    }
  }
  const payload = {
    organisationId: organisationOf(request),
    notification: { transport: { mode } }
  }
  const notification = existing
    ? await notificationsClient.update(request, draft.id, payload)
    : await createDraft(request, draft, payload)
  if (existing && notification.reference !== existing.reference) {
    throw new Error('Draft reference has unexpectedly changed during save')
  }
  await remember(request, notification)
  return notification
}

async function saveNotificationDetails(request, details, notification) {
  const updated = await notificationsClient.update(request, notification.id, {
    organisationId: organisationOf(request),
    notification: details
  })
  if (updated.reference !== notification.reference) {
    throw new Error('Draft reference has unexpectedly changed during save')
  }
  await remember(request, updated)
  return updated
}

export async function saveConsignmentDetails(request, details, notification) {
  if (!notification) {
    throw new Error('No saved notification for consignment details')
  }
  return saveNotificationDetails(request, details, notification)
}

export async function saveCommodities(request, details, notification) {
  if (!notification) {
    throw new Error('The notification draft must be saved before commodities')
  }
  return saveNotificationDetails(
    request,
    { commodities: details },
    notification
  )
}
