import { closeOptions, createElement, highlightOption } from './dom.js'

function extractShortName(name) {
  return name.split(/["(]/, 1)[0].trim()
}

function filterCommoditiesByQuery(commodities, query) {
  const normalizedQuery = query.trim().toLowerCase()
  return commodities.filter(
    (item) =>
      item.code.trim().toLowerCase().includes(normalizedQuery) ||
      extractShortName(item.name).toLowerCase().includes(normalizedQuery)
  )
}

function buildCommodityOption(commodity, index, onSelect) {
  const name = extractShortName(commodity.name)
  const option = createElement('div', '', 'app-commodity-option')
  option.id = `commodity-option-${index}`
  option.title = `${commodity.code} ${name}`
  option.setAttribute('role', 'option')
  option.append(
    createElement('strong', commodity.code),
    createElement('span', name)
  )
  option.addEventListener('mousedown', (event) => {
    event.preventDefault()
    onSelect(commodity)
  })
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

export function initCommodityPicker(
  { input, options, toggle },
  commodities,
  onChange
) {
  let matches = []
  let activeIndex = -1

  const select = (commodity) => {
    input.value = commodity.code
    activeIndex = -1
    onChange(commodity)
    closeOptions(input, options)
  }

  const showMatches = () => {
    populateCommodityOptions(options, matches, select)
    options.hidden = false
    input.setAttribute('aria-expanded', 'true')
  }

  const filterAndShow = () => {
    matches = filterCommoditiesByQuery(commodities, input.value)
    showMatches()
    activeIndex = -1
  }

  const navigate = (event, currentIndex) => {
    if (event.key === 'Escape') {
      return closeOptions(input, options)
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (options.hidden) {
        showMatches()
      }
      if (!matches.length) {
        return -1
      }

      const index = getArrowIndex(event.key, currentIndex, matches.length)
      highlightOption(input, options, index)
      return index
    }

    if (event.key === 'Enter' && currentIndex >= 0) {
      event.preventDefault()
      select(matches[currentIndex])
    }

    return currentIndex
  }

  input.addEventListener('focus', filterAndShow)
  toggle.addEventListener('mousedown', (event) => event.preventDefault())
  toggle.addEventListener('click', () => {
    const wasOpen = !options.hidden
    input.focus()
    if (wasOpen) {
      activeIndex = closeOptions(input, options)
      return
    }
    if (options.hidden) {
      filterAndShow()
    }
  })
  input.addEventListener('input', () => {
    activeIndex = -1
    onChange(undefined)
    filterAndShow()
  })
  input.addEventListener('blur', () => {
    activeIndex = closeOptions(input, options)
  })
  input.addEventListener('keydown', (event) => {
    activeIndex = navigate(event, activeIndex)
  })

  return () => {
    input.value = ''
    activeIndex = -1
    onChange(undefined)
  }
}
