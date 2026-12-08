import { reviewReturnContext } from './review-return.js'

describe('reviewReturnContext', () => {
  test('returns to the given review page for the exact review marker', () => {
    expect(reviewReturnContext('review', '2')).toEqual({
      reviewPage: 2,
      reviewUrl: '/notification/review-extracted-information?page=2'
    })
  })

  test.each([undefined, '', 'Review', 'review-extra', 'https://example.com'])(
    'is not in review mode for the marker %s',
    (from) => {
      expect(reviewReturnContext(from, '2')).toBeUndefined()
    }
  )

  test.each([
    undefined,
    '',
    '0',
    '-1',
    '2abc',
    '1e2',
    'https://example.com',
    '9007199254740992',
    ['2']
  ])('uses review page 1 for the page %s', (page) => {
    expect(reviewReturnContext('review', page)).toEqual({
      reviewPage: 1,
      reviewUrl: '/notification/review-extracted-information?page=1'
    })
  })
})
