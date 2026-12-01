import {
  getDocumentSummary,
  paginateDocumentSummary
} from '#/server/services/document-summary/index.js'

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
      reviewable: entry.type !== 'other' && !entry.status,
      reviewLabel: entry.reference
        ? entry.reference
        : `${documentTypeLabel(entry.type)} from ${fileName}`
    }))
  }))
}

export const reviewExtractedInformationController = {
  handler(request, h) {
    const requestedPage = Number(request.query.page)
    const summary = paginateDocumentSummary(getDocumentSummary(), requestedPage)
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
      pageTitle: 'Review extracted information',
      firstEntry: summary.firstEntry,
      lastEntry: summary.lastEntry,
      totalEntries: summary.totalEntries,
      pagination,
      groups: documentSummaryRows(summary.groups)
    })
  }
}
