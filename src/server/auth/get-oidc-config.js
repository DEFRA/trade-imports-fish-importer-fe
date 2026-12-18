import Wreck from '@hapi/wreck'

export async function getOidcConfig(url) {
  const { res, payload } = await Wreck.get(url, { json: true, timeout: 3000 })
  if (res.statusCode !== 200) {
    throw new Error(`Defra ID discovery failed: ${res.statusCode}`)
  }
  for (const field of [
    'issuer',
    'authorization_endpoint',
    'token_endpoint',
    'jwks_uri',
    'end_session_endpoint'
  ]) {
    if (!URL.canParse(payload?.[field])) {
      throw new Error(`Invalid Defra ID discovery field: ${field}`)
    }
  }
  return payload
}
