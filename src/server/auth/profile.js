import Jwt from '@hapi/jwt'

const ROLE_STATUS_ACTIVE = '3'

export function buildProfile(token) {
  const { payload } = Jwt.token.decode(token).decoded
  const organisationId = payload.currentRelationshipId

  return {
    sessionId: payload.sessionId,
    userId: String(payload.contactId),
    name: `${payload.firstName} ${payload.lastName}`,
    email: payload.email,
    organisationId,
    roles: getRolesForOrganisation(organisationId, payload.roles),
    organisationName: getOrganisationName(organisationId, payload.relationships)
  }
}

function getRolesForOrganisation(organisationId, roles = []) {
  return roles
    .map((entry) => entry.split(':'))
    .filter(
      ([relationshipId, , status]) =>
        relationshipId === organisationId && status === ROLE_STATUS_ACTIVE
    )
    .map(([, role]) => role)
}

function getOrganisationName(relationshipId, relationships = []) {
  const entry = relationships.find((item) =>
    item.startsWith(`${relationshipId}:`)
  )
  const [, , name] = entry?.split(':') ?? []

  return name
}
