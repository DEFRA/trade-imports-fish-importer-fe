import { closeOptions, createElement, highlightOption } from './dom.js'

function buildSpeciesOption(species, index, onSelect) {
  const option = createElement(
    'div',
    species.commonName,
    'app-commodity-option'
  )
  option.id = `species-option-${index}`
  option.title = species.commonName
  option.setAttribute('role', 'option')
  option.addEventListener('mousedown', (event) => event.preventDefault())
  option.addEventListener('click', () => onSelect(species))
  return option
}

function populateSpeciesOptions(options, species, onSelect) {
  options.replaceChildren()
  if (!species?.length) {
    options.append(
      createElement(
        'div',
        species
          ? 'No species available for this commodity'
          : 'Select a commodity first',
        'app-commodity-option'
      )
    )
    return
  }
  species.forEach((item, index) => {
    options.append(buildSpeciesOption(item, index, onSelect))
  })
}

function getArrowNavigationIndex(key, currentActiveIndex, itemsLength) {
  if (key === 'Home') {
    return 0
  }
  if (key === 'End') {
    return itemsLength - 1
  }
  if (key === 'ArrowDown') {
    return Math.min(currentActiveIndex + 1, itemsLength - 1)
  }
  return currentActiveIndex < 0
    ? itemsLength - 1
    : Math.max(currentActiveIndex - 1, 0)
}

function isSpeciesTypeAheadKey(event) {
  return (
    event.key.length === 1 &&
    event.key !== ' ' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  )
}

function findSpeciesByPrefix(event, items) {
  const now = Date.now()
  const lastSearchTime = event.target.dataset.lastSpeciesSearch || '0'
  const previousSearch = event.target.dataset.speciesSearch || ''
  const search =
    (now - Number.parseInt(lastSearchTime) > 1000 ? '' : previousSearch) +
    event.key.toLowerCase()

  event.target.dataset.lastSpeciesSearch = String(now)
  event.target.dataset.speciesSearch = search

  return items.findIndex((item) =>
    item.commonName.trim().toLowerCase().startsWith(search)
  )
}

function navigateSpecies(
  event,
  items,
  currentActiveIndex,
  { input, options, show, select }
) {
  if (event.key === 'Escape') {
    return closeOptions(input, options)
  }

  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault()
    if (options.hidden) {
      show(items)
    }
    if (!items?.length) {
      return -1
    }

    const index = getArrowNavigationIndex(
      event.key,
      currentActiveIndex,
      items.length
    )
    highlightOption(input, options, index)
    return index
  }

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (options.hidden) {
      return show(items)
    }
    if (currentActiveIndex >= 0) {
      select(items[currentActiveIndex])
      return currentActiveIndex
    }
    return closeOptions(input, options)
  }

  return currentActiveIndex
}

export function initSpeciesPicker(input, options, getSpecies) {
  let activeIndex = -1

  const setValue = (code, name) => {
    input.value = code
    const display = input.querySelector('span')
    if (display) {
      display.textContent = name
    }
  }

  const select = (species) => {
    setValue(species.faoCode, species.commonName)
    activeIndex = closeOptions(input, options)
  }

  const show = (items) => {
    populateSpeciesOptions(options, items, select)
    options.hidden = false
    input.setAttribute('aria-expanded', 'true')
    return -1
  }

  input.addEventListener('click', () => {
    activeIndex = options.hidden
      ? show(getSpecies())
      : closeOptions(input, options)
  })

  input.addEventListener('blur', () => {
    const items = getSpecies()
    if (activeIndex >= 0 && items) {
      select(items[activeIndex])
    } else {
      activeIndex = closeOptions(input, options)
    }
  })

  input.addEventListener('keydown', (event) => {
    const items = getSpecies()
    if (isSpeciesTypeAheadKey(event)) {
      const index = findSpeciesByPrefix(event, items ?? [])
      if (index >= 0) {
        if (options.hidden) {
          show(items)
        }
        activeIndex = index
        highlightOption(input, options, index)
      }
    } else {
      activeIndex = navigateSpecies(event, items, activeIndex, {
        input,
        options,
        show,
        select
      })
    }
  })

  return () => {
    setValue('', '')
    delete input.dataset.speciesSearch
    delete input.dataset.lastSpeciesSearch
    options.replaceChildren()
    activeIndex = closeOptions(input, options)
  }
}
