import { statusCodes } from '#/server/common/constants/status-codes.js'
import { saveConsignmentDetails } from '#/server/services/notifications/draft-session.js'
import { countries, isRestOfWorld } from './countries.js'
import { ports } from './ports.js'
import { ukDate } from './uk-date.js'
import { validateConsignmentDetails } from './validation.js'

// GOV.UK date examples use an unambiguous day and a single-digit month.
const minExampleDay = 13
const maxExampleMonth = 9

function arrivalDateExample(now = new Date()) {
  const example = ukDate(now)
  example.setUTCDate(example.getUTCDate() + 2)
  const month = example.getUTCMonth() + 1
  const year = example.getUTCFullYear()

  if (month > maxExampleMonth) {
    return `${minExampleDay} 1 ${year + 1}`
  }
  return `${Math.max(minExampleDay, example.getUTCDate())} ${month} ${year}`
}

function countryItems(selectedValue) {
  return [
    { value: '', text: 'Select a country' },
    ...countries.map((country) => ({
      value: country.value,
      text: country.text,
      attributes: { 'data-rest-of-world': String(isRestOfWorld(country)) }
    }))
  ].map((item) => ({ ...item, selected: item.value === selectedValue }))
}

function reviewContext(from, page) {
  if (from !== 'review') {
    return undefined
  }
  const parsedPage =
    typeof page === 'string' && /^\d+$/.test(page) ? Number(page) : 1
  const reviewPage =
    Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1
  return {
    reviewPage,
    reviewUrl: `/notification/review-extracted-information?page=${reviewPage}`
  }
}

function pageModel({ values = {}, errors = {}, journeyId, review } = {}) {
  const errorList = Object.values(errors)
    .filter(Boolean)
    .map(({ text, fields }) => ({ text, href: `#${fields[0]}` }))
  const countryValue = values['country-of-export']?.trim() ?? ''

  return {
    pageTitle: `${errorList.length ? 'Error: ' : ''}Consignment details`,
    journeyId,
    review,
    arrivalDateExample: arrivalDateExample(),
    values,
    errors: {
      ...errors,
      date: errors.date ?? errors.arrival,
      time: errors.time ?? errors.arrival
    },
    errorList,
    ports: [{ value: '', text: 'Select a port of entry' }, ...ports].map(
      (port) => ({
        ...port,
        selected: port.value === (values.port?.trim() ?? '')
      })
    ),
    countries: countryItems(countryValue)
  }
}

function consignmentValues(notification) {
  const content = notification?.notification
  const values = {
    'country-of-export': content?.countryOfExport ?? '',
    'ched-reference': content?.ched?.reference ?? ''
  }
  const arrival = content?.arrival
  if (!arrival) {
    return values
  }
  const [year, month, day] = arrival.expectedArrivalDate.split('-')
  const [hour, minute] = arrival.expectedArrivalTime.split(':')
  return {
    ...values,
    port: arrival.portOfEntry,
    'arrival-day': String(Number(day)),
    'arrival-month': String(Number(month)),
    'arrival-year': year,
    'arrival-hour': hour,
    'arrival-minute': minute
  }
}

export const consignmentDetailsController = {
  async handler(request, h) {
    return h.view(
      'notification/consignment-details/index',
      pageModel({
        values: consignmentValues(request.app.notification),
        journeyId: request.app.notification.id,
        review: reviewContext(request.query.from, request.query.page)
      })
    )
  }
}

export const submitConsignmentDetailsController = {
  async handler(request, h) {
    const notification = request.app.notification
    const result = validateConsignmentDetails(request.payload)
    const model = pageModel({
      ...result,
      journeyId: notification.id,
      review: reviewContext(request.payload.from, request.payload.reviewPage)
    })
    if (model.errorList.length) {
      return h
        .view('notification/consignment-details/index', model)
        .code(statusCodes.badRequest)
    }
    await saveConsignmentDetails(
      request,
      { arrival: result.arrival, ...result.exportDetails },
      notification
    )
    return h
      .redirect(model.review?.reviewUrl ?? '/notification/commodity-details')
      .code(statusCodes.seeOther)
  }
}
