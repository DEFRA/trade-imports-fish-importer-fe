import { config } from '#/config/config.js'
import { getOidcConfig } from '#/server/auth/get-oidc-config.js'
import { createState } from '#/server/auth/state.js'

export async function getSignOutUrl(request, idToken) {
  const { end_session_endpoint: endSessionEndpoint } = await getOidcConfig()
  const signOutUrl = new URL(endSessionEndpoint)

  signOutUrl.searchParams.set(
    'post_logout_redirect_uri',
    config.get('defraId.signOutRedirectUrl')
  )

  if (idToken) {
    signOutUrl.searchParams.set('id_token_hint', idToken)
  }

  signOutUrl.searchParams.set('state', createState(request))

  return signOutUrl.toString()
}
