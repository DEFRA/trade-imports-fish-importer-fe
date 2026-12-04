import { createElement } from './dom.js'

const ariaInvalid = 'aria-invalid'
const ariaDescribedBy = 'aria-describedby'
const formGroupSelector = '.govuk-form-group'
const formGroupErrorClass = 'govuk-form-group--error'

function createErrorSummary(errors) {
  const summary = createElement('div', '', 'govuk-error-summary')
  summary.setAttribute('role', 'alert')
  summary.tabIndex = -1
  summary.append(
    createElement('h2', 'There is a problem', 'govuk-error-summary__title')
  )
  const body = createElement('div', '', 'govuk-error-summary__body')
  const list = createElement('ul', '', 'govuk-list govuk-error-summary__list')
  for (const { id, message } of errors) {
    const item = createElement('li')
    const link = createElement('a', message)
    link.href = `#${id}`
    item.append(link)
    list.append(item)
  }
  body.append(list)
  summary.append(body)
  return summary
}

function clearInlineErrors(form) {
  form.querySelectorAll('[data-inline-error]').forEach((item) => item.remove())
}

function clearInputErrors(inputs) {
  for (const input of inputs) {
    input.removeAttribute(ariaInvalid)
    input.removeAttribute(ariaDescribedBy)
    input.closest(formGroupSelector)?.classList.remove(formGroupErrorClass)
  }
}

function attachInlineError(form, inputId, message) {
  const input = form.querySelector(`#${inputId}`)
  const group = input?.closest(formGroupSelector)
  if (!group) {
    return
  }
  group.classList.add(formGroupErrorClass)
  input.setAttribute(ariaInvalid, 'true')
  input.setAttribute(ariaDescribedBy, `${inputId}-error`)
  const inline = createElement('p', message, 'govuk-error-message')
  inline.id = `${inputId}-error`
  inline.dataset.inlineError = ''
  group.after(inline)
}

export function displayErrors(form, errorContainer, inputs, errors) {
  const title = document.querySelector('title')
  if (title) {
    const pageTitle = title.textContent.replace(/^Error: /, '')
    title.textContent = errors.length ? `Error: ${pageTitle}` : pageTitle
  }
  errorContainer.replaceChildren()
  clearInlineErrors(form)
  clearInputErrors(inputs)

  if (!errors.length) {
    return
  }

  const summary = createErrorSummary(errors)
  errorContainer.append(summary)

  const rowContainer = form.querySelector('[data-commodity-fields-row]')
  const rowErrors = []
  const otherErrors = []

  for (const error of errors) {
    const input = form.querySelector(`#${error.id}`)
    if (input && rowContainer?.contains(input)) {
      rowErrors.push(error)
    } else {
      otherErrors.push(error)
    }
  }

  if (rowErrors.length > 0) {
    const messages = rowErrors.map((e) => e.message).join(' | ')
    const inlineId = rowErrors[0].id

    const rowErrorsGroup = form.querySelectorAll(
      `#${rowErrors.map((e) => e.id).join(', #')}`
    )
    rowErrorsGroup.forEach((input) => {
      const group = input.closest(formGroupSelector)
      if (group) {
        group.classList.add(formGroupErrorClass)
        input.setAttribute(ariaInvalid, 'true')
      }
    })

    const inline = createElement('p', messages, 'govuk-error-message')
    inline.id = `${inlineId}-error`
    inline.dataset.inlineError = ''
    rowContainer.after(inline)

    rowErrorsGroup.forEach((input) => {
      input.setAttribute(ariaDescribedBy, `${inlineId}-error`)
    })
  }

  for (const error of otherErrors) {
    attachInlineError(form, error.id, error.message)
  }

  summary.focus()
}
