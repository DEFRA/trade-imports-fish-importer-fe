export const accountController = {
  handler(request, h) {
    return h.view('account/index', {
      pageTitle: 'Account information',
      user: request.auth.credentials
    })
  }
}
