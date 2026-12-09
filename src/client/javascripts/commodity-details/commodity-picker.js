import { closeOptions, createElement, highlightOption } from './dom.js'

function filterCommoditiesByQuery(commodities, query) {
  const normalizedQuery = query.trim().toLowerCase()
  return commodities.filter(
    (item) =>
      item.code.trim().toLowerCase().includes(normalizedQuery) ||
      item.shortName.toLowerCase().includes(normalizedQuery)
  )
}

function buildCommodityOption(commodity, index, onSelect) {
  const name = commodity.shortName
  const option = createElement('div', '', 'app-commodity-option')
  option.id = `commodity-option-${index}`
  option.title = `${commodity.code} ${name}`
  option.setAttribute('role', 'option')
  option.append(
    createElement('strong', commodity.code),
    createElement('span', name)
  )
  option.addEventListener('mousedown', (event) => event.preventDefault())
  option.addEventListener('click', () => onSelect(commodity))
  return option
}

function populateCommodityOptions(options, matches, onSelect) {
  options.replaceChildren()
  if (!matches.length) {
    options.append(
      createElement('div', 'No results found', 'app-commodity-option')
    )
    return
  }
  matches.forEach((item, index) => {
    options.append(buildCommodityOption(item, index, onSelect))
  })
}

function getArrowIndex(key, currentIndex, matchCount) {
  return key === 'ArrowDown'
    ? Math.min(currentIndex + 1, matchCount - 1)
    : Math.max(currentIndex - 1, 0)
}

function selectCommodity(picker, commodity) {
  const { input, options, onChange } = picker
  input.value = commodity.code
  picker.activeIndex = -1
  onChange(commodity)
  closeOptions(input, options)
}

function showCommodityMatches(picker) {
  const { input, options, matches } = picker
  input.removeAttribute('aria-activedescendant')
  populateCommodityOptions(options, matches, (commodity) =>
    selectCommodity(picker, commodity)
  )
  options.hidden = false
  input.setAttribute('aria-expanded', 'true')
}

function filterAndShowCommodityMatches(picker) {
  picker.matches = filterCommoditiesByQuery(
    picker.commodities,
    picker.input.value
  )
  showCommodityMatches(picker)
  picker.activeIndex = -1
}

function toggleCommodityOptions(picker) {
  const { input, options } = picker
  const wasOpen = !options.hidden
  input.focus()
  if (wasOpen) {
    picker.activeIndex = closeOptions(input, options)
    return
  }
  if (options.hidden) {
    filterAndShowCommodityMatches(picker)
  }
}

function clearCommoditySelection(picker) {
  const { onChange } = picker
  picker.activeIndex = -1
  onChange(undefined)
}

function navigateCommodityOptions(event, picker) {
  const { input, options, matches, activeIndex } = picker
  if (event.key === 'Escape') {
    return closeOptions(input, options)
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (options.hidden) {
      showCommodityMatches(picker)
    }
    if (!matches.length) {
      return -1
    }

    const index = getArrowIndex(event.key, activeIndex, matches.length)
    highlightOption(input, options, index)
    return index
  }

  if (event.key === 'Enter' && activeIndex >= 0) {
    event.preventDefault()
    selectCommodity(picker, matches[activeIndex])
    return -1
  }

  return activeIndex
}

export function initCommodityPicker(
  { input, options, toggle },
  commodities,
  onChange
) {
  const picker = {
    input,
    options,
    commodities,
    onChange,
    matches: [],
    activeIndex: -1
  }

  input.addEventListener('focus', () => filterAndShowCommodityMatches(picker))
  toggle.addEventListener('mousedown', (event) => event.preventDefault())
  toggle.addEventListener('click', () => toggleCommodityOptions(picker))
  input.addEventListener('input', () => {
    clearCommoditySelection(picker)
    filterAndShowCommodityMatches(picker)
  })
  input.addEventListener('blur', () => {
    picker.activeIndex = closeOptions(input, options)
  })
  input.addEventListener('keydown', (event) => {
    picker.activeIndex = navigateCommodityOptions(event, picker)
  })

  return () => {
    input.value = ''
    clearCommoditySelection(picker)
  }
}
