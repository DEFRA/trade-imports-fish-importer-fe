const catchCertificate = 'catch-certificate'
const processingStatement = 'processing-statement'
const nonManipulationDeclaration = 'non-manipulation-declaration'
const unableToClassify = 'unable-to-classify'

export default [
  {
    fileName: 'Ocean_Harvest_France_catch_and_processing_pack_2027.pdf',
    records: [
      {
        id: 'ocean-france-cc-001',
        reference: 'FRA 2026 CSP 000101',
        type: catchCertificate,
        fieldsExtracted: 15,
        totalFields: 42
      },
      {
        id: 'ocean-france-cc-002',
        reference: 'FRA 2026 CSP 000102',
        type: catchCertificate,
        fieldsExtracted: 42,
        totalFields: 42
      },
      {
        id: 'ocean-france-ps-001',
        reference: 'PS-FR-2026-0001',
        type: processingStatement,
        fieldsExtracted: 8,
        totalFields: 8
      }
    ]
  },
  {
    fileName: 'Netherlands_NMD_1688352_Feb_2026.pdf',
    records: [
      {
        id: 'netherlands-nmd-001',
        reference: 'CATCH.NM.NL.2026.1688352',
        type: nonManipulationDeclaration,
        fieldsExtracted: 10,
        totalFields: 10
      }
    ]
  },
  {
    fileName: 'Norway_catch_certificate_EU_2026.pdf',
    records: [
      {
        id: 'norway-cc-001',
        reference: 'NO-2026-CC-004417',
        type: catchCertificate,
        fieldsExtracted: 42,
        totalFields: 42
      }
    ]
  },
  {
    fileName: 'USA_NOAA_catch_and_processing_pack.pdf',
    records: [
      {
        id: 'usa-cc-001',
        reference: 'US-NOAA-2026-CC-00871',
        type: catchCertificate,
        fieldsExtracted: 36,
        totalFields: 42
      },
      {
        id: 'usa-ps-001',
        reference: 'US-NOAA-2026-PS-00214',
        type: processingStatement,
        fieldsExtracted: 6,
        totalFields: 8
      }
    ]
  },
  {
    fileName: 'Ghana_catch_certificate_scan.pdf',
    type: 'other',
    status: unableToClassify,
    records: []
  },
  {
    fileName: 'Spain_catch_processing_and_transit_document_pack_2027.pdf',
    records: [
      {
        id: 'spain-cc-001',
        reference: 'ESP/SGCI/AI/2026/101',
        type: catchCertificate,
        fieldsExtracted: 15,
        totalFields: 42
      },
      {
        id: 'spain-cc-002',
        reference: 'ESP/SGCI/AI/2026/102',
        type: catchCertificate,
        fieldsExtracted: 36,
        totalFields: 42
      },
      {
        id: 'spain-ps-001',
        reference: 'PS-ES-2026-0001',
        type: processingStatement,
        fieldsExtracted: 8,
        totalFields: 8
      },
      {
        id: 'spain-nmd-001',
        reference: 'CATCH.NM.ES.2026.0000457',
        type: nonManipulationDeclaration,
        fieldsExtracted: 9,
        totalFields: 10
      },
      {
        id: 'spain-other-001',
        type: 'other',
        status: unableToClassify,
        fieldsExtracted: null,
        totalFields: null
      }
    ]
  },
  {
    fileName: 'Philippines_tuna_catch_pack_2027.pdf',
    records: [
      {
        id: 'philippines-cc-001',
        reference: '608-BFAR12-TPJ-2026-1104-CCC',
        type: catchCertificate,
        fieldsExtracted: 42,
        totalFields: 42
      },
      {
        id: 'philippines-ps-001',
        reference: 'PH-PS-2026-0392',
        type: processingStatement,
        fieldsExtracted: 8,
        totalFields: 8
      }
    ]
  },
  {
    fileName: 'Lorient_catch_certificate_000348.pdf',
    records: [
      {
        id: 'lorient-cc-001',
        reference: 'FRA 2026 LOR 000348',
        type: catchCertificate,
        fieldsExtracted: 42,
        totalFields: 42
      }
    ]
  },
  {
    fileName: 'Mauritius_processing_statement.pdf',
    records: [
      {
        id: 'mauritius-ps-001',
        reference: 'MU-PS-2026-0115',
        type: processingStatement,
        fieldsExtracted: 4,
        totalFields: 8
      }
    ]
  },
  {
    fileName: 'Airway_bill_176-48213095.pdf',
    type: 'other',
    status: unableToClassify,
    records: []
  },
  {
    fileName: 'Packing_list_PL-2026-0098.pdf',
    type: 'other',
    status: unableToClassify,
    records: []
  },
  {
    fileName: 'Seaway_bill_MAEU243118765.pdf',
    type: 'other',
    status: unableToClassify,
    records: []
  },
  {
    fileName: 'Netherlands_NMD_QR_new_format.pdf',
    records: [
      {
        id: 'netherlands-nmd-002',
        reference: 'CATCH.NM.NL.2026.2203911',
        type: nonManipulationDeclaration,
        fieldsExtracted: 10,
        totalFields: 10
      }
    ]
  },
  {
    fileName: 'China_processing_statement_corrupted.pdf',
    type: 'other',
    status: unableToClassify,
    records: []
  },
  {
    fileName: 'catch_cert_Vigo_416.pdf',
    records: [
      {
        id: 'vigo-cc-001',
        reference: 'ESP/SGCI/VGO/2026/416',
        type: catchCertificate,
        fieldsExtracted: 42,
        totalFields: 42
      }
    ]
  }
]
