import {
  hasAtMostWeightDecimalPlaces,
  sumSpeciesWeights
} from '#/common/commodity-weights.js'

const WEIGHT_DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/

const normalize = (value) => value.trim().toLowerCase()

function isValidWeight(trimmed, number) {
  return (
    WEIGHT_DECIMAL_PATTERN.test(trimmed) &&
    Number.isFinite(number) &&
    number > 0
  )
}

function getWeightError(trimmedWeight, netWeightKg) {
  if (!isValidWeight(trimmedWeight, netWeightKg)) {
    return 'Enter a valid weight in kilograms'
  }
  if (sumSpeciesWeights([{ netWeightKg: trimmedWeight }]).error) {
    return 'Enter a weight with fewer digits'
  }
  if (!hasAtMostWeightDecimalPlaces(trimmedWeight)) {
    return 'Enter a weight with no more than 3 decimal places'
  }
  return null
}

export function addCommodityRow(rows, selected, species, weight) {
  const errors = []
  if (!selected) {
    errors.push({ id: 'commodityCode', message: 'Select a commodity code' })
  }
  if (!species) {
    errors.push({ id: 'species', message: 'Select a species' })
  }

  const trimmedWeight = weight.trim()
  const netWeightKg = Number(trimmedWeight)
  const weightError = getWeightError(trimmedWeight, netWeightKg)
  if (weightError) {
    errors.push({ id: 'weight', message: weightError })
  }
  if (errors.length) {
    return errors
  }

  const code = normalize(selected.code)
  const speciesCode = normalize(species.faoCode)
  const existingRows = rows.filter(
    (row) => normalize(row.commodityCode) === code
  )
  if (existingRows.some((row) => normalize(row.speciesCode) === speciesCode)) {
    return [
      {
        id: 'species',
        message: 'This commodity and species have already been added'
      }
    ]
  }

  rows.push({
    commodityCode: selected.code,
    description: existingRows[0]?.description ?? selected.name,
    speciesCode: species.faoCode,
    commonName: species.commonName,
    ...(species.scientificName
      ? { scientificName: species.scientificName }
      : {}),
    netWeightKg
  })
  return errors
}

export function flattenSavedCommodities(saved) {
  return saved.flatMap((commodity) =>
    commodity.species.map((species) => ({
      commodityCode: commodity.commodityCode,
      description: commodity.description ?? undefined,
      ...species
    }))
  )
}

function groupCommodityRows(rows) {
  const grouped = new Map()
  for (const row of rows) {
    const key = normalize(row.commodityCode)
    let commodity = grouped.get(key)
    if (!commodity) {
      commodity = {
        commodityCode: row.commodityCode,
        description: row.description,
        species: []
      }
      grouped.set(key, commodity)
    }

    commodity.species.push({
      speciesCode: row.speciesCode,
      commonName: row.commonName,
      ...(row.scientificName ? { scientificName: row.scientificName } : {}),
      netWeightKg: row.netWeightKg
    })
  }
  return [...grouped.values()]
}

export function prepareCommoditySubmission(rows, { code, species, weight }) {
  if (code.trim() || species || weight.trim()) {
    return {
      error: {
        id: 'commodityCode',
        message: 'Add or clear selected commodity details before continuing'
      }
    }
  }

  if (!rows.length) {
    return {
      error: {
        id: 'commodityCode',
        message: 'Add at least one commodity before continuing.'
      }
    }
  }

  // Rows restored from a saved draft skip the Add commodity weight check.
  const tooPrecise = rows.find(
    (row) => !hasAtMostWeightDecimalPlaces(row.netWeightKg)
  )
  if (tooPrecise) {
    const name = tooPrecise.commonName || tooPrecise.speciesCode
    return {
      error: {
        id: 'weight',
        message: `${name} (${tooPrecise.commodityCode}) has a weight with more than 3 decimal places. Remove it and add it again with a weight to no more than 3 decimal places`
      }
    }
  }

  const commodities = groupCommodityRows(rows)
  for (const commodity of commodities) {
    const { totalNetWeightKg, error } = sumSpeciesWeights(commodity.species)
    if (error) {
      return {
        error: {
          id: 'weight',
          message:
            error === 'overflow'
              ? 'The total weight for a commodity is too large'
              : 'Enter weights for the commodity with fewer digits'
        }
      }
    }

    commodity.totalNetWeightKg = totalNetWeightKg
  }

  return { commodities }
}
