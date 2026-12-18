import { sumWeightParts } from '#/common/commodity-weights.js'
import {
  documentTypeLabels,
  getDocumentSummary
} from '#/server/services/document-summary/index.js'
import { consignmentRows } from '../review-extracted-information/consignment-review/index.js'

const weightFormat = new Intl.NumberFormat('en-GB', {
  maximumSignificantDigits: 21
})
const integerFormat = new Intl.NumberFormat('en-GB')

function totalWeight(species) {
  // The combined decimal total need not fit in one JavaScript number.
  const { units, scale } = sumWeightParts(species)
  const digits = units.toString().padStart(scale + 1, '0')
  const point = digits.length - scale
  const whole = integerFormat.format(BigInt(digits.slice(0, point)))
  let end = digits.length
  while (end > point && digits[end - 1] === '0') {
    end--
  }
  const fraction = digits.slice(point, end)
  return fraction ? `${whole}.${fraction}` : whole
}

function splitGoods(goods) {
  const previewGoods = []
  const remainingGoods = []
  let previewSlots = 2
  for (const { code, species } of goods) {
    const preview = species.slice(0, previewSlots)
    const remaining = species.slice(previewSlots)
    if (preview.length) {
      previewGoods.push({ code, species: preview })
    }
    if (remaining.length) {
      remainingGoods.push({ code, species: remaining })
    }
    previewSlots -= preview.length
  }
  return { previewGoods, remainingGoods }
}

function documentRows() {
  const entries = getDocumentSummary().flatMap((file) =>
    file.records.length ? file.records : [file]
  )
  return [
    'catch-certificate',
    'processing-statement',
    'non-manipulation-declaration'
  ].map((type) => {
    const supplied = entries.filter((entry) => entry.type === type)
    return {
      type,
      label:
        type === 'non-manipulation-declaration'
          ? 'Non-Manipulation declaration'
          : documentTypeLabels[type],
      notProvided: type !== 'catch-certificate' && supplied.length === 0,
      references: supplied.map(
        (entry) => entry.reference?.trim() || 'Reference unavailable'
      )
    }
  })
}

export function showConfirmation(request, h) {
  const { reference, notification, createdBy } = request.app.notification
  const submittedByAgent =
    (notification.responsibleParty ?? createdBy?.actingAs) === 'AGENT'
  const species = notification.commodities.flatMap(
    (commodity) => commodity.species
  )
  const goods = notification.commodities.map((commodity) => ({
    code: commodity.commodityCode,
    species: commodity.species.map((entry) => ({
      name: entry.commonName ?? entry.speciesCode,
      weight: weightFormat.format(entry.netWeightKg)
    }))
  }))
  return h
    .view('notification/declaration/confirmation', {
      pageTitle: 'Import notification submitted',
      reference,
      contact: submittedByAgent ? notification.agent : notification.importer,
      contactLabel: submittedByAgent ? 'Agent' : 'Importer',
      goods,
      ...splitGoods(goods),
      speciesCount: species.length,
      totalWeight: totalWeight(species),
      consignment: consignmentRows(notification, 'Estimated arrival'),
      documents: documentRows(),
      chedReference:
        notification.exportRegion === 'REST_OF_WORLD'
          ? notification.ched.reference
          : null
    })
    .header('Cache-Control', 'no-store')
}
