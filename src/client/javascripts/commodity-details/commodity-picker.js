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

  const navigate = (event, currentActiveIndex) => {
    if (event.key === 'Escape') {
      return closeOptions(input, options)
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (options.hidden) {
        showMatches()
      }
      if (!matches.length) return -1

      const index =
        event.key === 'ArrowDown'
          ? Math.min(currentActiveIndex + 1, matches.length - 1)
          : Math.max(currentActiveIndex - 1, 0)
      highlightOption(input, options, index)
      return index
    }

    if (event.key === 'Enter' && currentActiveIndex >= 0) {
      event.preventDefault()
      select(matches[currentActiveIndex])
    }

    return currentActiveIndex
  }

  input.addEventListener('focus', filterAndShow)
  toggle.addEventListener('mousedown', (event) => event.preventDefault())
  toggle.addEventListener('click', () => {
    const wasOpen = !options.hidden
    input.focus()
    if (wasOpen) {
      activeIndex = closeOptions(input, options)
    } else if (options.hidden) {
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
