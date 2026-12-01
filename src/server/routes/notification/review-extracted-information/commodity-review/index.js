const weightFormatter = new Intl.NumberFormat('en-GB', {
  maximumSignificantDigits: 21
})

export function commodityReviewRows(commodities) {
  return commodities.flatMap(({ commodityCode, species }) =>
    species.map(({ commonName, netWeightKg }) => [
      { text: commodityCode },
      { text: commonName },
      { text: weightFormatter.format(netWeightKg), format: 'numeric' }
    ])
  )
}
