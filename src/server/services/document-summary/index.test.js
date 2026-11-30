import { getDocumentSummary, paginateDocumentSummary } from './index.js'

describe('document summary pagination', () => {
  test('shows ten summary entries on one page', () => {
    const records = Array.from({ length: 10 }, (_, index) => ({
      id: `record-${index + 1}`
    }))

    expect(
      paginateDocumentSummary(
        [{ fileName: 'catch-certificates.pdf', records }],
        1
      )
    ).toEqual({
      groups: [{ fileName: 'catch-certificates.pdf', entries: records }],
      page: 1,
      totalPages: 1,
      totalEntries: 10,
      firstEntry: 1,
      lastEntry: 10
    })
  })

  test('repeats a file group when its records cross a page boundary', () => {
    const records = Array.from({ length: 11 }, (_, index) => ({
      id: `record-${index + 1}`
    }))
    const fileGroups = [{ fileName: 'catch-certificates.pdf', records }]

    expect(paginateDocumentSummary(fileGroups, 1)).toEqual({
      groups: [
        {
          fileName: 'catch-certificates.pdf',
          entries: records.slice(0, 10)
        }
      ],
      page: 1,
      totalPages: 2,
      totalEntries: 11,
      firstEntry: 1,
      lastEntry: 10
    })
    expect(paginateDocumentSummary(fileGroups, 2)).toEqual({
      groups: [
        {
          fileName: 'catch-certificates.pdf',
          entries: [{ id: 'record-11' }]
        }
      ],
      page: 2,
      totalPages: 2,
      totalEntries: 11,
      firstEntry: 11,
      lastEntry: 11
    })
  })

  test('shows the remaining entries on the third page of 23', () => {
    const makeRecords = (first, last) =>
      Array.from({ length: last - first + 1 }, (_, index) => ({
        id: `record-${first + index}`
      }))
    const fileGroups = [
      { fileName: 'first.pdf', records: makeRecords(1, 8) },
      { fileName: 'second.pdf', records: makeRecords(9, 18) },
      { fileName: 'third.pdf', records: makeRecords(19, 23) }
    ]

    expect(paginateDocumentSummary(fileGroups, 3)).toEqual({
      groups: [
        {
          fileName: 'third.pdf',
          entries: [
            { id: 'record-21' },
            { id: 'record-22' },
            { id: 'record-23' }
          ]
        }
      ],
      page: 3,
      totalPages: 3,
      totalEntries: 23,
      firstEntry: 21,
      lastEntry: 23
    })
  })

  test.each([0, 1.5, 4])(
    'falls back to the first page when requested page %s is invalid',
    (requestedPage) => {
      const records = Array.from({ length: 23 }, (_, index) => ({
        id: `record-${index + 1}`
      }))

      expect(
        paginateDocumentSummary(
          [{ fileName: 'catch-certificates.pdf', records }],
          requestedPage
        )
      ).toMatchObject({
        page: 1,
        totalPages: 3,
        totalEntries: 23,
        firstEntry: 1,
        lastEntry: 10
      })
    }
  )

  test('counts unprocessable and zero-record files as one entry each', () => {
    const fileGroups = [
      {
        fileName: 'unclassified.pdf',
        type: 'other',
        status: 'unable-to-classify',
        records: []
      },
      {
        fileName: 'empty-catch-certificate.pdf',
        type: 'catch-certificate',
        status: 'no-records-extracted',
        records: []
      }
    ]

    expect(paginateDocumentSummary(fileGroups, 1)).toEqual({
      groups: [
        {
          fileName: 'unclassified.pdf',
          entries: [{ type: 'other', status: 'unable-to-classify' }]
        },
        {
          fileName: 'empty-catch-certificate.pdf',
          entries: [
            { type: 'catch-certificate', status: 'no-records-extracted' }
          ]
        }
      ],
      page: 1,
      totalPages: 1,
      totalEntries: 2,
      firstEntry: 1,
      lastEntry: 2
    })
  })

  test('returns seeded file groups with 18 summary entries and the known totals', () => {
    const fileGroups = getDocumentSummary()
    const page = paginateDocumentSummary(fileGroups, 1)
    const records = fileGroups.flatMap(({ records }) => records)

    expect(page.totalEntries).toBe(18)
    expect(records.length).toBeGreaterThan(0)
    expect(
      records
        .filter((record) => record.type === 'catch-certificate')
        .every((record) => record.totalFields === 42)
    ).toBe(true)
    expect(records.some((record) => record.type === 'catch-certificate')).toBe(
      true
    )
    expect(
      records
        .filter((record) => record.type === 'processing-statement')
        .every((record) => record.totalFields === 8)
    ).toBe(true)
    expect(
      records.some((record) => record.type === 'processing-statement')
    ).toBe(true)
    expect(
      records
        .filter((record) => record.type === 'non-manipulation-declaration')
        .every((record) => record.totalFields === 10)
    ).toBe(true)
    expect(
      records.some((record) => record.type === 'non-manipulation-declaration')
    ).toBe(true)
    expect(records.some((record) => record.type === 'other')).toBe(true)
    const recordWithoutReference = fileGroups
      .find(({ fileName }) => fileName === 'catch_cert_Vigo_416.pdf')
      .records.find(({ id }) => id === 'vigo-cc-001')
    expect(recordWithoutReference).not.toHaveProperty('reference')
    expect(
      fileGroups.some(({ status }) => status === 'unable-to-classify')
    ).toBe(true)
    expect(
      fileGroups.some(({ status }) => status === 'no-records-extracted')
    ).toBe(true)
  })
})
