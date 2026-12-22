import { accountController } from './controller.js'

describe('#accountController', () => {
  test('renders the account view with the signed-in user', () => {
    const credentials = { crn: 'crn-1', name: 'Aren Valtoris-Okafor' }
    const request = { auth: { credentials } }
    const h = { view: vi.fn() }

    accountController.handler(request, h)

    expect(h.view).toHaveBeenCalledWith('account/index', {
      pageTitle: 'Account information',
      user: credentials
    })
  })
})
