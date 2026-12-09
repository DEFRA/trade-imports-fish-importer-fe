export function organisationOf(request) {
  const organisationId = request.auth?.credentials?.organisationId
  if (typeof organisationId !== 'string' || !organisationId) {
    throw new Error('No signed-in importer organisation')
  }
  return organisationId
}
