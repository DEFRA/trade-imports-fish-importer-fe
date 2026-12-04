import { initCommodityPicker } from './commodity-picker.js'
import { createElement } from './dom.js'
import { displayErrors } from './errors.js'
import {
  addCommodityRow,
  flattenSavedCommodities,
  prepareCommoditySubmission
} from './rows.js'
import { initSpeciesPicker } from './species-picker.js'
import { saveFailureMessage, submitCommodityForm } from './submit.js'

function renderCommodityRows(table, summary, rows, onRemove) {
  summary.hidden = rows.length === 0
  table.replaceChildren()

  rows.forEach((row, index) => {
    const tr = createElement('tr', '', 'govuk-table__row')
    for (const value of [
      row.commodityCode,
      row.commonName,
      String(row.netWeightKg)
    ]) {
      tr.append(createElement('td', value, 'govuk-table__cell'))
    }

    const cell = createElement('td', '', 'govuk-table__cell')
    const removeBtn = createElement('button', 'Remove', 'app-remove-commodity')
    removeBtn.type = 'button'
    removeBtn.setAttribute(
      'aria-label',
      `Remove ${row.commonName}, ${row.commodityCode}`
    )
    removeBtn.addEventListener('click', () => onRemove(index))
    cell.append(removeBtn)
    tr.append(cell)
    table.append(tr)
  })
}

function initCommoditySelection(form, codeInput, speciesInput, commodities) {
  let selected

  const resetSpecies = initSpeciesPicker(
    speciesInput,
    form.querySelector('#species-options'),
    () => selected?.species
  )
  const resetCommodity = initCommodityPicker(
    {
      input: codeInput,
      options: form.querySelector('#commodity-options'),
      toggle: form.querySelector('.app-commodity-dropdown__toggle')
    },
    commodities,
    (commodity) => {
      selected = commodity
      resetSpecies()
    }
  )

  return { getSelectedCommodity: () => selected, resetCommodity }
}

function bindCommoditySubmission(
  form,
  { rows, codeInput, speciesInput, weightInput, renderRows, showErrors }
) {
  const commoditiesInput = form.querySelector('[data-commodities]')
  let submitting = false

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (submitting) {
      return
    }

    const { error, commodities: grouped } = prepareCommoditySubmission(rows, {
      code: codeInput.value,
      species: speciesInput.value,
      weight: weightInput.value
    })
    if (error) {
      showErrors([error])
      return
    }

    commoditiesInput.value = JSON.stringify(grouped)
    submitting = true
    showErrors([])

    try {
      const result = await submitCommodityForm(form)
      if (result.redirectUrl) {
        window.location.assign(result.redirectUrl)
      } else if (result.error) {
        showErrors([result.error])
      } else {
        rows.length = 0
        renderRows()
        showErrors([])
      }
    } catch (err) {
      console.error('Failed to save commodity details', err)
      showErrors([{ id: 'save-commodity', message: saveFailureMessage }])
    } finally {
      submitting = false
    }
  })
}

export function initCommodityDetails() {
  const form = document.querySelector('[data-commodity-form]')
  if (!form) {
    return
  }

  const commodities = JSON.parse(form.dataset.reference).sort((a, b) =>
    a.code.localeCompare(b.code)
  )
  const rows = flattenSavedCommodities(JSON.parse(form.dataset.saved))
  const codeInput = form.querySelector('#commodityCode')
  const speciesInput = form.querySelector('#species')
  const weightInput = form.querySelector('#weight')
  const table = form.querySelector('[data-rows]')
  const summary = form.querySelector('[data-commodity-summary]')
  const errorContainer = form.querySelector('[data-errors]')
  const { getSelectedCommodity, resetCommodity } = initCommoditySelection(
    form,
    codeInput,
    speciesInput,
    commodities
  )

  const showErrors = (errors) => {
    displayErrors(
      form,
      errorContainer,
      [codeInput, speciesInput, weightInput],
      errors
    )
  }

  const renderRows = () => {
    renderCommodityRows(table, summary, rows, (index) => {
      rows.splice(index, 1)
      renderRows()
      showErrors([])
      const focusTarget =
        table.querySelectorAll('.app-remove-commodity')[
          Math.min(index, rows.length - 1)
        ] ?? codeInput
      focusTarget.focus()
    })
  }

  form.querySelector('[data-add-commodity]').addEventListener('click', () => {
    const selected = getSelectedCommodity()
    const selectedSpecies = selected?.species.find(
      (item) => item.faoCode === speciesInput.value
    )
    const errors = addCommodityRow(
      rows,
      selected,
      selectedSpecies,
      weightInput.value
    )
    if (errors.length) {
      showErrors(errors)
      return
    }

    weightInput.value = ''
    resetCommodity()
    renderRows()
    showErrors([])
  })
  bindCommoditySubmission(form, {
    rows,
    codeInput,
    speciesInput,
    weightInput,
    renderRows,
    showErrors
  })
  renderRows()
}
