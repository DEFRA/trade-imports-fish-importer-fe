import Boom from '@hapi/boom'
import {
  getDocumentSummary,
  paginateDocumentSummary
} from '#/server/services/document-summary/index.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

function documentTypeLabel(type) {
  const labels = {
    'catch-certificate': 'Catch Certificate',
    'processing-statement': 'Processing Statement',
    'non-manipulation-declaration': 'Non-Manipulation Declaration',
    other: 'Other'
  }

  return labels[type] ?? 'Other'
}

function entryStatusLabel(entry) {
  const labels = {
    'unable-to-classify': 'N/A',
    'no-records-extracted': 'No records extracted'
  }

  return labels[entry.status] ?? 'N/A'
}

function fieldsExtractedTagClass() {
  return 'govuk-tag--grey'
}

function isReviewable(entry) {
  return entry.type !== 'other' && !entry.status
}

function summaryPageUrl(query) {
  const page = Number(query.page)
  return Number.isSafeInteger(page) && page > 0
    ? `/notification/review-extracted-information?page=${page}`
    : '/notification/review-extracted-information'
}

function summaryUnavailable(request, h, error) {
  request.logger.error({ err: error }, 'Failed to load document summary')
  return h
    .view('notification/review-extracted-information/unavailable', {
      pageTitle: 'There is a problem with the service',
      retryUrl: `${request.url.pathname}${request.url.search}`
    })
    .code(statusCodes.serviceUnavailable)
}

function documentSummaryRows(groups) {
  return groups.map(({ fileName, entries }) => ({
    fileName,
    entries: entries.map((entry) => ({
      ...entry,
      reference: entry.reference ?? 'No reference could be extracted',
      typeLabel: documentTypeLabel(entry.type),
      fieldsExtracted:
        entry.fieldsExtracted != null && entry.totalFields != null
          ? `${entry.fieldsExtracted}/${entry.totalFields}`
          : entryStatusLabel(entry),
      fieldsExtractedTagClass:
        entry.fieldsExtracted != null && entry.totalFields != null
          ? fieldsExtractedTagClass()
          : undefined,
      reviewable: isReviewable(entry),
      reviewLabel: entry.reference
        ? entry.reference
        : `${documentTypeLabel(entry.type)} from ${fileName}`
    }))
  }))
}

export const reviewExtractedInformationController = {
  handler(request, h) {
    let documentSummary
    try {
      documentSummary = getDocumentSummary()
    } catch (error) {
      return summaryUnavailable(request, h, error)
    }

    const requestedPage = Number(request.query.page)
    const summary = paginateDocumentSummary(documentSummary, requestedPage)
    const pagination = {
      items: Array.from({ length: summary.totalPages }, (_, index) => {
        const page = index + 1

        return {
          number: page,
          href: `${request.path}?page=${page}`,
          current: page === summary.page
        }
      }),
      previous:
        summary.page > 1
          ? { href: `${request.path}?page=${summary.page - 1}` }
          : undefined,
      next:
        summary.page < summary.totalPages
          ? { href: `${request.path}?page=${summary.page + 1}` }
          : undefined
    }

    return h.view('notification/review-extracted-information/index', {
      pageTitle:
        summary.totalPages > 1
          ? `Review extracted information (page ${summary.page} of ${summary.totalPages})`
          : 'Review extracted information',
      firstEntry: summary.firstEntry,
      lastEntry: summary.lastEntry,
      totalEntries: summary.totalEntries,
      page: summary.page,
      journeyId: request.app.notificationDraft.id,
      pagination,
      groups: documentSummaryRows(summary.groups)
    })
  }
}

export const submitReviewExtractedInformationController = {
  handler(request, h) {
    const page = Number(request.query.page)
    const pageQuery =
      Number.isSafeInteger(page) && page > 0 ? `?page=${page}` : ''
    return h
      .redirect(`/notification/next-step${pageQuery}`)
      .code(statusCodes.seeOther)
  }
}

export const declarationPlaceholderController = {
  handler(request, h) {
    return h.view('notification/review-extracted-information/declaration', {
      pageTitle: 'Declaration',
      backUrl: summaryPageUrl(request.query)
    })
  }
}

export const documentPlaceholderController = {
  handler(request, h) {
    let documentSummary
    try {
      documentSummary = getDocumentSummary()
    } catch (error) {
      return summaryUnavailable(request, h, error)
    }

    const exists = documentSummary.some(({ records }) =>
      records.some(
        (record) =>
          record.id === request.params.recordId && isReviewable(record)
      )
    )
    if (!exists) {
      throw Boom.notFound()
    }

    return h.view('notification/review-extracted-information/document', {
      pageTitle: 'Review document',
      backUrl: summaryPageUrl(request.query)
    })
  }
}
