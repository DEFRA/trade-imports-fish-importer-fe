import { FakeElement } from '#/test-helpers/commodity-details-dom.js'

import cookies from './cookies.js'

function createBanner() {
  const form = { submit: vi.fn() }
  const question = new FakeElement()
  const accept = new FakeElement()
  const reject = new FakeElement()
  const accepted = new FakeElement()
  const rejected = new FakeElement()
  const container = Object.assign(new FakeElement(), {
    closest: (selector) => (selector === 'form' ? form : null),
    dataset: { crumb: 'csrf-token', gtmKey: 'GTM-TEST123' }
  })
  for (const confirmation of [accepted, rejected]) {
    confirmation.setAttribute('hidden', 'hidden')
    confirmation.querySelector = () => new FakeElement()
  }
  const elements = {
    '.js-cookies-container': container,
    '.js-cookies-banner': container,
    '.js-question-banner': question,
    '.js-cookies-button-accept': accept,
    '.js-cookies-button-reject': reject,
    '.js-cookies-accepted': accepted,
    '.js-cookies-rejected': rejected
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
  vi.stubGlobal('location', { hostname: 'import.example.test' })
  vi.stubGlobal('addEventListener', vi.fn())
  vi.stubGlobal('XMLHttpRequest', function () {
    return request
  })
  vi.stubGlobal('dataLayer', undefined)

  cookies.init()
  return {
    form,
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
  const { question, reject, rejected, expireCookie, request } = createBanner()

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
})

test('accepting analytics loads Tag Manager without resubmitting a successfully saved choice', () => {
  const { accept, accepted, appendToHead, form, request } = createBanner()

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
  const { reject, form, request } = createBanner()

  reject.trigger('click')
  request.status = 403
  request.onload()

  expect(form.submit).toHaveBeenCalledOnce()
})
