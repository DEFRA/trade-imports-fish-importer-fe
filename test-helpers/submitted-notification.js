export const submittedNotification = {
  id: 'a495eae6-c0c8-4b79-b032-f0bb8f2f377e',
  reference: 'GBN-FIS-26-AXN04',
  organisationId: 'test-org-north-quay-seafood',
  status: 'SUBMITTED',
  concurrencyToken: 3,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-02T10:30:00Z',
  submittedAt: '2026-12-02T10:30:00Z',
  notification: {
    importer: {
      name: 'North Quay Seafood Ltd',
      email: 'north-quay-seafood@example.com'
    },
    transport: { mode: 'VESSEL' },
    arrival: {
      portOfEntry: 'FELIXSTOWE',
      expectedArrivalDate: '2027-01-31',
      expectedArrivalTime: '09:30',
      expectedArrivalAt: '2027-01-31T09:30:00Z'
    },
    countryOfExport: 'IS',
    exportRegion: 'REST_OF_WORLD',
    ched: { reference: 'CHEDP.GB.2027.1234567' },
    commodities: [
      {
        commodityCode: '03036390',
        totalNetWeightKg: 2500.12607,
        species: [
          {
            speciesCode: 'HAD',
            commonName: 'Haddock',
            netWeightKg: 2500.12567
          },
          { speciesCode: 'WHG', commonName: 'Whiting', netWeightKg: 0.0004 }
        ]
      },
      {
        commodityCode: '16042070',
        totalNetWeightKg: 0.1,
        species: [
          { speciesCode: 'HAD', commonName: 'Haddock', netWeightKg: 0.1 }
        ]
      }
    ],
    declaration: {
      acceptedByUserId: 'original-signer',
      acceptedAt: '2026-12-02T10:30:00Z',
      optionVersion: 'v1',
      statements: [{ code: 'IMPORT_NOTIFICATION_DECLARATION', accepted: true }]
    }
  }
}
