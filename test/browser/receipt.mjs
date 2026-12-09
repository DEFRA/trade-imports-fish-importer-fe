import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer as createHttpServer } from 'node:http'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { submittedNotification } from '#/test-helpers/submitted-notification.js'

let backend
let frontend
let browser
const receiptPath = `/notification/confirmation/${submittedNotification.id}`
const receipt = structuredClone(submittedNotification)
const [firstCommodity] = receipt.notification.commodities
firstCommodity.species.push({
  speciesCode: 'MAC',
  commonName: 'Atlantic Mackerel',
  netWeightKg: 57443
})
firstCommodity.totalNetWeightKg = 59943.12607

before(async () => {
  backend = createHttpServer((request, response) => {
    if (
      request.url ===
        `/notifications/${submittedNotification.id}?status=SUBMITTED` &&
      request.headers['x-organisation-id'] ===
        submittedNotification.organisationId
    ) {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(receipt))
    } else {
      response.writeHead(404).end()
    }
  }).listen(0, '127.0.0.1')
  await once(backend, 'listening')
  config.set('notificationApiUrl', `http://127.0.0.1:${backend.address().port}`)
  config.set('host', '127.0.0.1')
  config.set('port', 0)
  config.set('auth.testUserSignInEnabled', true)
  config.set('isProduction', true)
  frontend = await createServer()
  await frontend.start()
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH
  })
})

after(async () => {
  await browser?.close()
  await frontend?.stop({ timeout: 0 })
  backend?.close()
})

async function openReceipt(t, options = {}) {
  const context = await browser.newContext(options)
  t.after(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(`${frontend.info.uri}${receiptPath}`)
  await page.getByLabel('North Quay Importer', { exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page
    .getByRole('heading', { name: 'Import notification submitted' })
    .waitFor()
  return page
}

test('the receipt leaves more space before and after its content on desktop than on mobile', async (t) => {
  const page = await openReceipt(t)
  const spacing = () =>
    page.getByRole('main').evaluate((el) => {
      const { paddingTop, paddingBottom } = window.getComputedStyle(el)
      return [parseFloat(paddingTop), parseFloat(paddingBottom)]
    })
  const [desktopTop, desktopBottom] = await spacing()
  await page.setViewportSize({ width: 390, height: 844 })
  const [mobileTop, mobileBottom] = await spacing()
  assert.ok(desktopTop > mobileTop, 'space above the confirmation panel')
  assert.ok(desktopBottom > mobileBottom, 'space below the receipt actions')
})

test('the Goods counts appear on consecutive lines without an extra gap', async (t) => {
  const page = await openReceipt(t)
  const commodityCodes = page.getByText(/^\d+ commodity codes$/)
  const species = page.getByText(/^\d+ species$/)

  for (const [media, width] of [
    ['screen', 1280],
    ['screen', 320],
    ['print', 1280]
  ]) {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ media })
    await page.evaluate(() => document.fonts.ready)
    const { top, lineHeight } = await commodityCodes.evaluate((el) => ({
      top: el.getBoundingClientRect().top,
      lineHeight: parseFloat(window.getComputedStyle(el).lineHeight)
    }))
    const speciesTop = await species.evaluate(
      (el) => el.getBoundingClientRect().top
    )
    const distance = speciesTop - top
    assert.ok(
      Math.abs(distance - lineHeight) < 1,
      `${media} at ${width}px: counts are ${distance}px apart, expected one line (${lineHeight}px)`
    )
  }
})

test('a keyboard user can reveal the remaining goods without moving the columns', async (t) => {
  const page = await openReceipt(t)
  const goods = page.getByRole('table', { name: 'Submitted goods' })
  const headings = goods.getByRole('columnheader')
  const columns = () =>
    headings.evaluateAll((cells) =>
      cells.map((cell) => {
        const { x, width } = cell.getBoundingClientRect()
        return [x, width]
      })
    )
  const toggle = page.getByRole('button', { name: 'Show more goods' })
  await toggle.waitFor()
  assert.equal(await goods.getByRole('row').count(), 3)
  const collapsedColumns = await columns()
  const statusLink = page.getByRole('link', { name: 'GBN-FIS-26-AXN04' })
  const textColor = (el) => window.getComputedStyle(el).color
  assert.equal(
    await toggle.evaluate(textColor),
    await statusLink.evaluate(textColor)
  )
  await toggle.focus()
  await page.keyboard.press('Enter')
  const less = page.getByRole('button', { name: 'Show less goods' })
  assert.equal(await less.getAttribute('aria-expanded'), 'true')
  assert.equal(await goods.getByRole('row').count(), 5)
  assert.deepEqual(await columns(), collapsedColumns)
  await page.keyboard.press('Space')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await goods.getByRole('row').count(), 3)
})

test('goods codes and weights stay on one line in their columns on a narrow screen', async (t) => {
  const page = await openReceipt(t, { viewport: { width: 320, height: 800 } })
  const goods = page.getByRole('table', { name: 'Submitted goods' })
  for (const cell of [
    goods.getByRole('columnheader', { name: 'Species' }),
    goods.getByRole('rowheader', { name: '03036390' }),
    goods.getByRole('cell', { name: '2,500.12567 kg' })
  ]) {
    const { lines, bounds } = await cell.evaluate((el) => {
      const text = document.createRange()
      text.selectNodeContents(el)
      return {
        lines: [...text.getClientRects()].map((rect) => rect.toJSON()),
        bounds: el.getBoundingClientRect().toJSON()
      }
    })
    const label = await cell.innerText()
    assert.equal(lines.length, 1, `${label} should not wrap`)
    assert.ok(
      lines[0].left >= bounds.left && lines[0].right <= bounds.right,
      `${label} (${lines[0].width}px) should fit in its ${bounds.width}px column`
    )
  }
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    ),
    true
  )
})

test('references expand only when complete entries overflow the available line and adapt on resize', async (t) => {
  const page = await openReceipt(t, { viewport: { width: 320, height: 800 } })
  const list = page.getByRole('list', {
    name: 'Non-Manipulation Declaration references'
  })
  const more = page.getByRole('button', {
    name: 'Show more Non-Manipulation Declaration references'
  })
  await more.waitFor()
  const references = list.getByRole('listitem')
  assert.deepEqual(await references.allInnerTexts(), [
    'CATCH.NM.NL.2026.1688352'
  ])
  await more.focus()
  await page.keyboard.press('Space')
  assert.deepEqual(await references.allInnerTexts(), [
    'CATCH.NM.NL.2026.1688352,',
    'CATCH.NM.ES.2026.0000457,',
    'CATCH.NM.NL.2026.2203911'
  ])
  // Exercise shorter references without changing the shared review seed.
  await references.evaluateAll((items) => {
    const references = [
      'NM-NL-2026-1688352',
      'NM-ES-2026-0000457',
      'NM-NL-2026-2203911'
    ]
    items.forEach((item, index) => {
      item.firstChild.textContent = references[index]
    })
  })
  await page
    .getByRole('button', {
      name: 'Show less Non-Manipulation Declaration references'
    })
    .click()
  await page.setViewportSize({ width: 480, height: 800 })
  await references.nth(1).waitFor()
  assert.deepEqual(await references.allInnerTexts(), [
    'NM-NL-2026-1688352,',
    'NM-ES-2026-0000457'
  ])
  assert.equal(await more.isVisible(), true)
  await page.setViewportSize({ width: 640, height: 800 })
  await more.waitFor({ state: 'hidden' })
  assert.equal(await list.getByRole('listitem').count(), 3)
  const positions = await list
    .getByRole('listitem')
    .evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().top)
    )
  assert.equal(new Set(positions).size, 1)
  await page.setViewportSize({ width: 320, height: 800 })
  await more.waitFor()
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    ),
    true
  )
})

test('both record actions print all submitted goods and references even when collapsed', async (t) => {
  const page = await openReceipt(t, { viewport: { width: 320, height: 800 } })
  const save = page.getByRole('button', { name: 'Save', exact: true })
  const print = page.getByRole('button', {
    name: 'print this page',
    exact: true
  })
  await page.getByText('Save or print this page for your records.').waitFor()
  const printCalls = await page.evaluateHandle(() => {
    const calls = []
    window.print = () => calls.push('print')
    return calls
  })
  await save.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  assert.equal(
    await print.evaluate((el) => el === document.activeElement),
    true
  )
  await page.keyboard.press('Enter')
  assert.deepEqual(await printCalls.jsonValue(), ['print', 'print'])

  const goods = page.getByRole('table', { name: 'Submitted goods' })
  assert.equal(await goods.getByRole('row').count(), 3)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await goods.getByRole('row').count(), 5)
  assert.match(await goods.innerText(), /0\.0004\skg/)
  for (const [type, count] of [
    ['Catch Certificate', 9],
    ['Processing Statement', 5],
    ['Non-Manipulation Declaration', 3]
  ]) {
    const list = page.getByRole('list', { name: `${type} references` })
    assert.equal(await list.getByRole('listitem').count(), count, type)
  }
  assert.equal(
    await page.getByText('Other supporting documents', { exact: true }).count(),
    0
  )
  assert.equal(await page.getByRole('main').getByRole('button').count(), 0)
  assert.equal(
    await page
      .getByText('View submitted notification', { exact: true })
      .isVisible(),
    false
  )
})

test('without JavaScript the full receipt, print instructions and onward navigation work on mobile', async (t) => {
  const page = await openReceipt(t, {
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 }
  })
  assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1)
  assert.equal(
    await page
      .getByRole('table', { name: 'Submitted goods' })
      .getByRole('row')
      .count(),
    5
  )
  assert.equal(
    await page
      .getByRole('list', { name: 'Catch Certificate references' })
      .getByRole('listitem')
      .count(),
    9
  )
  assert.equal(
    await page.getByRole('button', { name: /^Show (more|less)/ }).count(),
    0
  )
  assert.equal(
    await page.getByText(/Use your browser’s print option/).isVisible(),
    true
  )
  const onward = page.getByRole('button', {
    name: 'View submitted notification'
  })
  await onward.focus()
  const [detail] = await Promise.all([
    page.waitForResponse((response) =>
      response.request().isNavigationRequest()
    ),
    page.keyboard.press('Enter')
  ])
  assert.equal(detail.status(), 404)
  await page.getByRole('heading', { name: '404', exact: true }).waitFor()
})
