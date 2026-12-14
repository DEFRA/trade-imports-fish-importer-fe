import { getDocumentSummary, paginateDocumentSummary } from './index.js'

describe('document summary pagination', () => {
  test('returns an empty result without an entry range when there are no files', () => {
    expect(paginateDocumentSummary([], 1)).toEqual({
      groups: [],
      page: 1,
      totalPages: 0,
      totalEntries: 0,
      firstEntry: 0,
      lastEntry: 0
    })
  })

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
        status: 'unable-to-classify',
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
          entries: [{ type: 'catch-certificate', status: 'unable-to-classify' }]
        }
      ],
      page: 1,
      totalPages: 1,
      totalEntries: 2,
      firstEntry: 1,
      lastEntry: 2
    })
  })

  test('returns the spreadsheet file order with 23 summary entries and the known totals', () => {
    const fileGroups = getDocumentSummary()
    const page = paginateDocumentSummary(fileGroups, 1)
    const records = fileGroups.flatMap(({ records }) => records)

    expect(page.totalEntries).toBe(23)
    expect(fileGroups.map(({ fileName }) => fileName)).toEqual([
      'Ocean_Harvest_France_catch_and_processing_pack_2027.pdf',
      'Netherlands_NMD_1688352_Feb_2026.pdf',
      'Norway_catch_certificate_EU_2026.pdf',
      'USA_NOAA_catch_and_processing_pack.pdf',
      'Ghana_catch_certificate_scan.pdf',
      'Spain_catch_processing_and_transit_document_pack_2027.pdf',
      'Philippines_tuna_catch_pack_2027.pdf',
      'Lorient_catch_certificate_000348.pdf',
      'Mauritius_processing_statement.pdf',
      'Airway_bill_176-48213095.pdf',
      'Packing_list_PL-2026-0098.pdf',
      'Seaway_bill_MAEU243118765.pdf',
      'Netherlands_NMD_QR_new_format.pdf',
      'China_processing_statement_corrupted.pdf',
      'catch_cert_Vigo_416.pdf'
    ])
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
    const vigoRecord = fileGroups
      .find(({ fileName }) => fileName === 'catch_cert_Vigo_416.pdf')
      .records.find(({ id }) => id === 'vigo-cc-001')
    expect(vigoRecord.reference).toBe('ESP/SGCI/VGO/2026/416')
    expect(
      fileGroups.some(({ status }) => status === 'unable-to-classify')
    ).toBe(true)
  })

  test('splits the Spain pack across pages and shows three entries on the final page', () => {
    const fileGroups = getDocumentSummary()
    const firstPage = paginateDocumentSummary(fileGroups, 1)
    const secondPage = paginateDocumentSummary(fileGroups, 2)
    const thirdPage = paginateDocumentSummary(fileGroups, 3)

    expect(firstPage.groups.at(-1)).toMatchObject({
      fileName: 'Spain_catch_processing_and_transit_document_pack_2027.pdf',
      entries: [
        { reference: 'ESP/SGCI/AI/2026/101' },
        { reference: 'ESP/SGCI/AI/2026/102' }
      ]
    })
    expect(secondPage.groups[0]).toMatchObject({
      fileName: 'Spain_catch_processing_and_transit_document_pack_2027.pdf',
      entries: [
        { reference: 'PS-ES-2026-0001' },
        { reference: 'CATCH.NM.ES.2026.0000457' },
        { type: 'other', status: 'unable-to-classify' }
      ]
    })
    expect(thirdPage).toMatchObject({
      page: 3,
      totalPages: 3,
      totalEntries: 23,
      firstEntry: 21,
      lastEntry: 23
    })
    expect(thirdPage.groups.map(({ fileName }) => fileName)).toEqual([
      'Netherlands_NMD_QR_new_format.pdf',
      'China_processing_statement_corrupted.pdf',
      'catch_cert_Vigo_416.pdf'
    ])
    expect(thirdPage.groups.flatMap(({ entries }) => entries)).toHaveLength(3)
  })
})
