import Joi from 'joi'

import {
  transportModeOptions,
  transportModes
} from '#/server/common/constants/transport-methods.js'

const selectionError = 'Select how the consignment is being transported'

export const transportDetailsSchema = Joi.object({
  journeyId: Joi.string().uuid().required(),
  transportMethod: Joi.string()
    .valid(...transportModes)
    .required()
})

export function transportDetailsModel(selected, invalid, journeyId) {
  const errorMessage = invalid ? selectionError : undefined
  const radios = {
    idPrefix: 'transportMethod',
    name: 'transportMethod',
    fieldset: {
      legend: {
        text: 'How is the consignment being transported?',
        classes: 'govuk-fieldset__legend--m'
      }
    },
    items: transportModeOptions.map((option) => ({
      ...option,
      checked: option.value === selected
    }))
  }
  if (errorMessage) {
    radios.errorMessage = { text: errorMessage }
  }
  return {
    pageTitle: invalid ? 'Error: Transport details' : 'Transport details',
    journeyId,
    radios,
    errorSummary: errorMessage
      ? {
          titleText: 'There is a problem',
          errorList: [{ text: errorMessage, href: '#transportMethod' }]
        }
      : null
  }
}
