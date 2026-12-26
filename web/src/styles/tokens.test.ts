import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/styles/tokens.css', 'utf8')
const [light = '', dark = ''] = css.split(":root[data-theme='dark']")
const colours = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2] ?? '']))

function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string) {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

const text: [string, string][] = [
  ...['ink', 'ink-2', 'upright'].flatMap((ink) => ['ground', 'surface', 'surface-2', 'upright-soft'].map((on): [string, string] => [ink, on])),
  ['on-fill', 'upright-fill'],
  ['beam-ink', 'beam-soft'],
  ['alert-ink', 'alert-soft'],
  ['ink', 'alert-soft'],
  ['ink-2', 'alert-soft'],
  ['label-ink', 'label'],
  ['label-ink-2', 'label'],
]
// Borders of controls and marks that carry meaning.
const marks: [string, string][] = [
  ['line-strong', 'surface'],
  ['steel', 'surface'],
  ['beam', 'surface'],
  ['upright', 'surface'],
]

describe.each([
  ['light', colours(light)],
  ['dark', { ...colours(light), ...colours(dark) }],
])('%s theme', (_name, theme) => {
  const ratio = ([a, b]: [string, string]) => contrast(theme[a] ?? '', theme[b] ?? '')
  it.each(text)('%s on %s reaches 4.5:1', (...pair) => expect(ratio(pair)).toBeGreaterThanOrEqual(4.5))
  it('steps the ABC classes evenly away from the surface', () => {
    const steps = ['abc-c', 'abc-b', 'abc-a', 'abc-aa', 'abc-aaa'].map((step) => ratio([step, 'surface']))
    expect(steps).toEqual(steps.toSorted((a, b) => a - b))
    expect(steps[0]).toBeGreaterThanOrEqual(1.9)
  })
  it.each(marks)('%s on %s reaches 3:1', (...pair) => expect(ratio(pair)).toBeGreaterThanOrEqual(3))
})
