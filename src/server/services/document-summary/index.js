import seededDocumentSummary from './seeded-document-summary.js'

const pageSize = 10
export const documentTypeLabels = {
  'catch-certificate': 'Catch Certificate',
  'processing-statement': 'Processing Statement',
  'non-manipulation-declaration': 'Non-Manipulation Declaration',
  other: 'Other'
}

export function getDocumentSummary() {
  return structuredClone(seededDocumentSummary)
}

export function paginateDocumentSummary(fileGroups, pageNumber) {
  const entries = fileGroups.flatMap(({ fileName, records, type, status }) =>
    records.length
      ? records.map((record) => ({ fileName, entry: record }))
      : [{ fileName, entry: { type, status } }]
  )
  const totalEntries = entries.length
  const totalPages = Math.ceil(totalEntries / pageSize)
  const page =
    Number.isInteger(pageNumber) && pageNumber >= 1 && pageNumber <= totalPages
      ? pageNumber
      : 1
  const startIndex = (page - 1) * pageSize
  const pageEntries = entries.slice(startIndex, startIndex + pageSize)
  const groups = []

  for (const { fileName, entry } of pageEntries) {
    const lastGroup = groups.at(-1)
    if (lastGroup?.fileName === fileName) {
      lastGroup.entries.push(entry)
    } else {
      groups.push({ fileName, entries: [entry] })
    }
  }

  return {
    groups,
    page,
    totalPages,
    totalEntries,
    firstEntry: pageEntries.length ? startIndex + 1 : 0,
    lastEntry: startIndex + pageEntries.length
  }
}
