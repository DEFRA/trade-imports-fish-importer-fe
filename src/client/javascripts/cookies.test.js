import { FakeElement } from '#/test-helpers/commodity-details-dom.js'

import cookies from './cookies.js'

function createPage({
  banner = true,
  gtmKey = 'GTM-TEST123',
  gtmScriptLoaded = false
} = {}) {
  const form = { submit: vi.fn() }
  const question = new FakeElement()
  const accept = new FakeElement()
  const reject = new FakeElement()
  const accepted = new FakeElement()
  const rejected = new FakeElement()
  const container = Object.assign(new FakeElement(), {
    closest: (selector) => (selector === 'form' ? form : null),
    dataset: { crumb: 'csrf-token', gtmKey }
  })
  const hideAccepted = new FakeElement()
  const hideRejected = new FakeElement()
  for (const [confirmation, hide] of [
    [accepted, hideAccepted],
    [rejected, hideRejected]
  ]) {
    confirmation.setAttribute('hidden', 'hidden')
    confirmation.querySelector = (selector) =>
      selector === '.js-hide' ? hide : null
  }
  const elements = {
    ...(banner && {
      '.js-cookies-container': container,
      '.js-cookies-banner': container,
      '.js-question-banner': question,
      '.js-cookies-button-accept': accept,
      '.js-cookies-button-reject': reject,
      '.js-cookies-accepted': accepted,
      '.js-cookies-rejected': rejected
    }),
    ...(gtmScriptLoaded && {
      'script[src*="googletagmanager.com/gtm.js"]': new FakeElement()
    })
  }
  const expireCookie = vi.fn()
  const appendToHead = vi.fn()
  const request = {
    open: vi.fn(),
    setRequestHeader: vi.fn(),
    send: vi.fn()
  }
  vi.stubGlobal('document', {
    querySelector: (selector) => elements[selector] ?? null,
    createElement: (tag) => ({ tag }),
    head: { appendChild: appendToHead },
    get cookie() {
      return '_ga_test=analytics; session=essential'
    },
    set cookie(value) {
      expireCookie(value)
    }
  })
  const reload = vi.fn()
  vi.stubGlobal('location', { hostname: 'import.example.test', reload })
  const windowListeners = new Map()
  vi.stubGlobal('addEventListener', (name, callback) => {
    windowListeners.set(name, callback)
  })
  vi.stubGlobal('XMLHttpRequest', function () {
    return request
  })
  vi.stubGlobal('dataLayer', undefined)

  cookies.init()
  return {
    container,
    form,
    hideAccepted,
    hideRejected,
    reload,
    windowListeners,
    question,
    accept,
    reject,
    accepted,
    rejected,
    expireCookie,
    appendToHead,
    request
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('rejecting analytics opens the rejection confirmation, removes analytics cookies and saves the choice', () => {
  const { form, question, reject, rejected, expireCookie, request } =
    createPage()

  const click = reject.trigger('click')

  expect(click.preventDefault).toHaveBeenCalledOnce()
  expect(question.attributes.has('hidden')).toBe(true)
  expect(rejected.attributes.has('hidden')).toBe(false)
  expect(rejected.focus).toHaveBeenCalledOnce()
  expect(expireCookie.mock.calls.flat()).toEqual([
    '_ga_test=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/',
    '_ga_test=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=import.example.test',
    '_ga_test=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=.import.example.test',
    '_ga_test=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=.example.test'
  ])
  expect(request.open).toHaveBeenCalledWith('POST', '/cookies', true)
  expect(request.setRequestHeader).toHaveBeenCalledWith(
    'Content-Type',
    'application/json'
  )
  expect(JSON.parse(request.send.mock.lastCall[0])).toEqual({
    analytics: false,
    async: true,
    crumb: 'csrf-token'
  })

  request.status = 200
  request.onload()
  expect(form.submit).not.toHaveBeenCalled()
  expect(rejected.attributes.has('hidden')).toBe(false)
})

test('accepting analytics loads Tag Manager without resubmitting a successfully saved choice', () => {
  const { accept, accepted, appendToHead, form, request } = createPage()

  accept.trigger('click')

  expect(accepted.attributes.has('hidden')).toBe(false)
  expect(appendToHead).toHaveBeenCalledWith({
    tag: 'script',
    async: true,
    src: 'https://www.googletagmanager.com/gtm.js?id=GTM-TEST123'
  })
  expect(JSON.parse(request.send.mock.lastCall[0])).toMatchObject({
    analytics: true
  })

  request.status = 204
  request.onload()
  expect(form.submit).not.toHaveBeenCalled()
})

test('submits the native form if the server rejects the asynchronous choice', () => {
  const { reject, form, request } = createPage()

  reject.trigger('click')
  request.status = 403
  request.onload()

  expect(form.submit).toHaveBeenCalledOnce()
})

test('submits the native form if the asynchronous choice cannot reach the server', () => {
  const { accept, form, request } = createPage()

  accept.trigger('click')
  request.onerror()

  expect(form.submit).toHaveBeenCalledOnce()
})

test('accepting analytics without a configured Tag Manager key saves the choice without loading Tag Manager', () => {
  const { accept, accepted, appendToHead, request } = createPage({
    gtmKey: ''
  })

  accept.trigger('click')

  expect(accepted.attributes.has('hidden')).toBe(false)
  expect(appendToHead).not.toHaveBeenCalled()
  expect(globalThis.dataLayer).toBeUndefined()
  expect(JSON.parse(request.send.mock.lastCall[0])).toMatchObject({
    analytics: true
  })
})

test('the confirmation leaves the tab order once focus moves away from it', () => {
  const { accept, accepted } = createPage()

  accept.trigger('click')
  expect(accepted.attributes.get('tabindex')).toBe('-1')

  accepted.trigger('blur')
  expect(accepted.attributes.has('tabindex')).toBe(false)
})

test.each([
  ['accepted', 'accept', 'hideAccepted'],
  ['rejected', 'reject', 'hideRejected']
])(
  'hides the cookie banner from the %s confirmation',
  (_, choice, hideButton) => {
    const page = createPage()

    page[choice].trigger('click')
    expect(page.container.attributes.has('hidden')).toBe(false)

    page[hideButton].trigger('click')
    expect(page.container.attributes.has('hidden')).toBe(true)
  }
)

test('removes stale analytics cookies when consent is recorded but Tag Manager is not loaded', () => {
  const { expireCookie } = createPage({ banner: false })

  expect(expireCookie.mock.calls.flat()).toContain(
    '_ga_test=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/'
  )
  expect(expireCookie.mock.calls.flat()).not.toContainEqual(
    expect.stringContaining('session=')
  )
})

test('keeps analytics cookies when Tag Manager is loaded after analytics were accepted', () => {
  const { expireCookie } = createPage({ banner: false, gtmScriptLoaded: true })

  expect(expireCookie).not.toHaveBeenCalled()
})

test('does not remove analytics cookies while the cookie banner awaits a choice', () => {
  const { expireCookie } = createPage()

  expect(expireCookie).not.toHaveBeenCalled()
})

test('removes analytics cookies and reloads when the browser restores the page from the back-forward cache', () => {
  const { expireCookie, reload, windowListeners } = createPage({
    gtmScriptLoaded: true
  })

  windowListeners.get('pageshow')({ persisted: true })

  expect(expireCookie.mock.calls.flat()).toContain(
    '_ga_test=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=.example.test'
  )
  expect(reload).toHaveBeenCalledOnce()
})

test('does not reload on a normal page load', () => {
  const { expireCookie, reload, windowListeners } = createPage()

  windowListeners.get('pageshow')({ persisted: false })

  expect(expireCookie).not.toHaveBeenCalled()
  expect(reload).not.toHaveBeenCalled()
})
