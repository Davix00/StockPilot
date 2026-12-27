import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { forgetDatabase } from '../api/waking.ts'
import { setLanguage } from '../i18n/language.ts'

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

// The demo is awake unless a test says otherwise.
beforeEach(() => forgetDatabase())

afterEach(() => {
  cleanup()
  // Tests are written in English unless they say otherwise.
  setLanguage('en')
  vi.unstubAllGlobals()
})
