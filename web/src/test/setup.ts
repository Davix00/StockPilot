import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// What jsdom does not have. Screens are tested at desktop width unless a test says otherwise.
window.matchMedia = (query) => {
  const list = new EventTarget() as MediaQueryList
  return Object.assign(list, { matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {} })
}
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true
}
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
