function decimalParts(weight) {
  const [mantissa, exponent = '0'] = String(weight).split('e')
  const [whole, fraction = ''] = mantissa.split('.')

  return {
    units: BigInt(whole + fraction),
    scale: fraction.length - Number(exponent)
  }
}

export const MAX_WEIGHT_DECIMAL_PLACES = 3

// Ignores trailing zeros, so 1.2340 counts as 3 decimal places.
export function hasAtMostWeightDecimalPlaces(weight) {
  let { units, scale } = decimalParts(weight)
  while (scale > 0 && units % 10n === 0n) {
    units /= 10n
    scale -= 1
  }
  return scale <= MAX_WEIGHT_DECIMAL_PLACES
}

function unitsAtScale({ units, scale }, targetScale) {
  return units * 10n ** BigInt(targetScale - scale)
}

export function sumWeightParts(species) {
  let sum = { units: 0n, scale: 0 }

  for (const { netWeightKg } of species) {
    const weight = decimalParts(netWeightKg)
    const scale = Math.max(sum.scale, weight.scale)
    sum = {
      units: unitsAtScale(sum, scale) + unitsAtScale(weight, scale),
      scale
    }
  }

  return sum
}

export function sumSpeciesWeights(species) {
  const sum = sumWeightParts(species)
  const totalNetWeightKg = Number(`${sum.units}e${-sum.scale}`)
  if (!Number.isFinite(totalNetWeightKg)) {
    return { error: 'overflow' }
  }

  // Check that JSON will send the exact decimal sum, not a rounded total.
  const encoded = decimalParts(totalNetWeightKg)
  const comparisonScale = Math.max(sum.scale, encoded.scale)
  if (
    unitsAtScale(sum, comparisonScale) !==
    unitsAtScale(encoded, comparisonScale)
  ) {
    return { error: 'precision' }
  }

  return { totalNetWeightKg }
}
