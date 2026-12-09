import { findCountry } from '../../consignment-details/countries.js'
import { ports } from '../../consignment-details/ports.js'

const notProvided = 'Not provided'

function formatArrivalDateTime(arrival) {
  if (!arrival?.expectedArrivalDate || !arrival.expectedArrivalTime) {
    return notProvided
  }
  const [year, month, day] = arrival.expectedArrivalDate.split('-')
  return `${day}/${month}/${year} at ${arrival.expectedArrivalTime}`
}

export function consignmentReviewRows(notification) {
  const { arrival, countryOfExport, ched } = notification
  const port = ports.find((item) => item.value === arrival?.portOfEntry)
  const country = findCountry(countryOfExport)

  const rows = [
    {
      key: { text: 'Port of entry' },
      value: { text: port?.text ?? arrival?.portOfEntry ?? notProvided }
    },
    {
      key: { text: 'Expected arrival date and time' },
      value: { text: formatArrivalDateTime(arrival) }
    },
    {
      key: { text: 'Country of export' },
      value: { text: country?.text ?? countryOfExport ?? notProvided }
    }
  ]
  if (ched?.reference?.trim()) {
    rows.push({
      key: { text: 'CHED reference' },
      value: { text: ched.reference }
    })
  }
  return rows
}
