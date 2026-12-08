const reviewPath = '/notification/review-extracted-information'

export function reviewReturnContext(from, page) {
  if (from !== 'review') {
    return undefined
  }

  const parsedPage =
    typeof page === 'string' && /^\d+$/.test(page) ? Number(page) : 1
  const reviewPage =
    Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1

  return {
    reviewPage,
    reviewUrl: `${reviewPath}?page=${reviewPage}`
  }
}
