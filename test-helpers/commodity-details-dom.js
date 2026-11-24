export class FakeElement {
  attributes = new Map()
  children = []
  listeners = new Map()
  dataset = {}
  hidden = true
  value = ''
  focus = vi.fn()
  scrollIntoView = vi.fn()

  setAttribute(name, value) {
    this.attributes.set(name, value)
  }

  removeAttribute(name) {
    this.attributes.delete(name)
  }

  append(...children) {
    this.children.push(...children)
  }

  replaceChildren(...children) {
    this.children = children
  }

  addEventListener(name, callback) {
    this.listeners.set(name, callback)
  }

  trigger(name, properties) {
    const event = { preventDefault: vi.fn(), target: this, ...properties }
    this.listeners.get(name)(event)
    return event
  }

  querySelectorAll(selector) {
    return this.children.flatMap((child) => {
      const matches =
        selector === '[role="option"]'
          ? child.attributes.get('role') === 'option'
          : selector === `.${child.className}`
      return [...(matches ? [child] : []), ...child.querySelectorAll(selector)]
    })
  }

  closest() {
    return null
  }
}

export function stubDocument(querySelector = () => null) {
  vi.stubGlobal('document', {
    querySelector,
    createElement: () => new FakeElement()
  })
}
