import { AUTH_STRATEGIES } from '#/server/common/constants/auth-strategies.js'

export const accountController = {
  options: {
    auth: { strategy: AUTH_STRATEGIES.SESSION }
  },
  handler(request, h) {
    return h.view('account/index', {
      pageTitle: 'Account information',
      user: request.auth.credentials
    })
  }
}
