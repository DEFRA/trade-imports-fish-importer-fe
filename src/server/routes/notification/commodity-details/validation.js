import Joi from 'joi'

import {
  hasAtMostWeightDecimalPlaces,
  sumSpeciesWeights
} from '#/common/commodity-weights.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

const speciesSchema = Joi.object({
  speciesCode: Joi.string().trim().min(1).required(),
  commonName: Joi.string().trim().min(1).required(),
  scientificName: Joi.string().optional(),
  netWeightKg: Joi.number().greater(0).max(Number.MAX_VALUE).required()
}).unknown(false)

const commodityListSchema = Joi.array()
  .items(
    Joi.object({
      commodityCode: Joi.string().trim().min(1).required(),
      description: Joi.string().optional(),
      species: Joi.array().items(speciesSchema).min(1).required(),
      totalNetWeightKg: Joi.number().greater(0).max(Number.MAX_VALUE).required()
    }).unknown(false)
  )
  .min(1)
  .required()

function normalizeCode(code) {
  return code.trim().toLowerCase()
}

function invalidCommodityDetails(message = 'Invalid commodity details') {
  return Object.assign(new Error(message), {
    statusCode: statusCodes.badRequest
  })
}

function parseCommodityList(field) {
  if (typeof field !== 'string') {
    return field
  }
  try {
    return JSON.parse(field)
  } catch {
    throw invalidCommodityDetails()
  }
}

function validateCommodityListShape(commodities) {
  const { error, value } = commodityListSchema.validate(commodities)
  if (error) {
    throw invalidCommodityDetails()
  }
  return value
}

function assertUniqueCodes(entries, codeField) {
  const codes = entries.map((entry) => normalizeCode(entry[codeField]))
  if (new Set(codes).size !== codes.length) {
    throw invalidCommodityDetails()
  }
}

function assertWeightDecimalPlaces(commodity) {
  if (
    !commodity.species.every(({ netWeightKg }) =>
      hasAtMostWeightDecimalPlaces(netWeightKg)
    )
  ) {
    throw invalidCommodityDetails()
  }
}

function assertTotalMatchesSpeciesWeights(commodity) {
  const { totalNetWeightKg, error } = sumSpeciesWeights(commodity.species)
  if (error || totalNetWeightKg !== commodity.totalNetWeightKg) {
    throw invalidCommodityDetails()
  }
}

export function validateSubmittedCommodities(payload) {
  const commodities = validateCommodityListShape(
    parseCommodityList(payload?.commodities)
  )
  assertUniqueCodes(commodities, 'commodityCode')
  for (const commodity of commodities) {
    assertUniqueCodes(commodity.species, 'speciesCode')
    assertWeightDecimalPlaces(commodity)
    assertTotalMatchesSpeciesWeights(commodity)
  }
  return commodities
}

function resolveSpeciesSelection(species, speciesReferences) {
  const code = normalizeCode(species.speciesCode)
  const reference = speciesReferences.find(
    (entry) => normalizeCode(entry.faoCode) === code
  )
  if (!reference) {
    throw invalidCommodityDetails('Species is not listed for commodity')
  }

  return {
    speciesCode: reference.faoCode,
    commonName: reference.commonName,
    ...(reference.scientificName
      ? { scientificName: reference.scientificName }
      : {}),
    netWeightKg: species.netWeightKg
  }
}

function resolveCommoditySelection(commodity, referenceData) {
  const code = normalizeCode(commodity.commodityCode)
  const reference = referenceData.find(
    (entry) => normalizeCode(entry.code) === code
  )
  if (!reference) {
    throw invalidCommodityDetails('Unknown commodity code')
  }

  return {
    commodityCode: reference.code,
    description: reference.name,
    totalNetWeightKg: commodity.totalNetWeightKg,
    species: commodity.species.map((species) =>
      resolveSpeciesSelection(species, reference.species)
    )
  }
}

export function resolveCommoditySelections(commodities, referenceData) {
  return commodities.map((commodity) =>
    resolveCommoditySelection(commodity, referenceData)
  )
}
