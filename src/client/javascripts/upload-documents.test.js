import {
  FakeElement,
  stubDocument
} from '#/test-helpers/commodity-details-dom.js'
import { initUploadDocuments } from './upload-documents.js'

function setup() {
  const chooser = new FakeElement()
  const input = Object.assign(new EventTarget(), { files: [] })
  const rows = new FakeElement()
  const table = { hidden: true, tBodies: [rows] }
  const upload = {
    querySelector: (selector) => (selector === 'button' ? chooser : input)
  }
  Object.defineProperty(rows, 'rows', { get: () => rows.children })
  rows.querySelectorAll = () => rows.children.slice()
  const template = {
    content: {
      cloneNode() {
        const name = {}
        const button = new FakeElement()
        const row = {
          name,
          button,
          querySelector: (selector) => (selector === 'th' ? name : button),
          remove: () => rows.children.splice(rows.children.indexOf(row), 1)
        }
        return row
      }
    }
  }
  const elements = {
    '[data-module="govuk-file-upload"]': upload,
    '[data-upload-table]': table,
    '[data-upload-preview]': template
  }
  stubDocument((selector) => elements[selector])
  document.querySelectorAll = () => []
  vi.stubGlobal(
    'DataTransfer',
    class {
      files = []
      items = { add: (file) => this.files.push(file) }
    }
  )
  initUploadDocuments()

  return {
    chooser,
    table,
    select(...files) {
      input.files = files
      input.dispatchEvent(new Event('change'))
    },
    queuedFiles: () => input.files,
    displayedNames: () => rows.children.map(({ name }) => name.textContent),
    removeButton: (index) => rows.children[index].button
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

test('keeps files from successive selections in the native multipart input', () => {
  const page = setup()
  const first = new File(['one'], 'first.pdf')
  const second = new File(['two'], 'second.pdf')
  const third = new File(['three'], 'third.pdf')
  page.select(first, second)
  page.select(third)
  page.select()

  expect(page.queuedFiles()).toEqual([first, second, third])
  expect(page.displayedNames()).toEqual([
    'first.pdf',
    'second.pdf',
    'third.pdf'
  ])
})

test('removes only the chosen file and returns focus to the remaining controls', () => {
  const page = setup()
  const first = new File(['one'], 'report.pdf')
  const second = new File(['two'], 'report.pdf')
  page.select(first)
  page.select(second)
  page.removeButton(0).trigger('click')

  expect(page.queuedFiles()).toEqual([second])
  expect(page.queuedFiles()[0]).toBe(second)
  expect(page.removeButton(0).focus).toHaveBeenCalledOnce()

  page.removeButton(0).trigger('click')
  expect(page.queuedFiles()).toHaveLength(0)
  expect(page.table.hidden).toBe(true)
  expect(page.chooser.focus).toHaveBeenCalledOnce()
})
