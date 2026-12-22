import { getSafeRedirect } from './get-safe-redirect.js'

describe('#getSafeRedirect', () => {
  test.each([
    '/',
    '/inspections',
    '/inspection/GB-IUU-2026-11002?returnUrl=%2Finspections#active'
  ])('allows the local path %s', (redirect) => {
    expect(getSafeRedirect(redirect)).toBe(redirect)
  })

  test.each([
    ['a non-string', undefined],
    ['a null value', null],
    ['an object', {}],
    ['an empty string', ''],
    ['a relative path', 'inspections'],
    ['an absolute URL', 'https://evil.example/path'],
    ['a protocol-relative URL', '//evil.example'],
    ['a path containing a scheme', '/redirect?to=https://evil.example'],
    ['a backslash path', '/\\evil.example'],
    ['a path with a line break', '/path\r\nSet-Cookie: a=b'],
    ['a path with a newline', '/path\nfoo']
  ])('falls back to / for %s', (_label, redirect) => {
    expect(getSafeRedirect(redirect)).toBe('/')
  })
})
