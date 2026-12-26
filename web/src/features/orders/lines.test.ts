import { describe, expect, it } from 'vitest'
import { applyEdits, describeChanges, dropLine, editLine, parseCost, parseQty, receiptLines, toRequestLines, type LineEdits } from './lines.ts'
import type { Order, OrderLine } from './types.ts'

const line = (productId: number, orderedQty: number, receivedQty = 0, unitCost = 2.5): OrderLine => ({
  productId,
  sku: `SKU-${productId}`,
  productName: `Part ${productId}`,
  orderedQty,
  receivedQty,
  outstandingQty: orderedQty - receivedQty,
  unitCost,
  lineValue: orderedQty * unitCost,
})
const none: LineEdits = new Map()

describe('what a person can type', () => {
  it.each([['12', 12], [' 1,250 ', 1250], ['1000000', 1_000_000], ['0', null], ['-3', null], ['1.5', null], ['1,25', null], ['1000001', null], ['', null], ['ten', null]])(
    'reads the quantity %j as %j',
    (text, qty) => expect(parseQty(text)).toBe(qty),
  )
  it.each([['12.5', 12.5], ['$1,250.75', 1250.75], ['0', 0], ['0.1234', 0.1234], ['0.12345', null], ['-1', null], ['', null]])('reads the cost %j as %j', (text, cost) =>
    expect(parseCost(text)).toBe(cost),
  )
})

describe('edits over the lines of an order', () => {
  it('changes nothing until something is typed', () => {
    const rows = applyEdits([line(1, 10)], none)
    expect(rows[0]).toMatchObject({ qty: '10', cost: '2.5', changed: false, value: 25 })
  })

  it('sends the order as it will be: changed, removed and added lines', () => {
    let edits = editLine(none, 1, { qty: '1,200' })
    edits = dropLine(edits, { productId: 2, isNew: false })
    edits = editLine(edits, 9, { qty: '5', added: { sku: 'SKU-9', productName: 'Part 9', unitCost: 4 } })
    expect(toRequestLines(applyEdits([line(1, 10), line(2, 20), line(3, 30)], edits))).toEqual([
      { productId: 1, qty: 1200, unitCost: 2.5 },
      { productId: 3, qty: 30, unitCost: 2.5 },
      { productId: 9, qty: 5, unitCost: 4 },
    ])
  })

  it('forgets an added line that is removed again', () => {
    const edits = editLine(none, 9, { qty: '5', added: { sku: 'SKU-9', productName: 'Part 9', unitCost: 4 } })
    expect(dropLine(edits, { productId: 9, isNew: true }).size).toBe(0)
  })

  it('keeps what was typed and takes over what somebody else changed', () => {
    const edits = editLine(none, 1, { qty: '15' })
    const rows = applyEdits([line(1, 12), line(2, 99), line(4, 7)], edits)
    expect(rows.map((row) => [row.productId, row.qty, row.changed])).toEqual([[1, '15', true], [2, '99', false], [4, '7', false]])
  })

  it('does not repeat a product that somebody else added meanwhile', () => {
    const edits = editLine(none, 9, { qty: '5', added: { sku: 'SKU-9', productName: 'Part 9', unitCost: 4 } })
    const rows = applyEdits([line(9, 3)], edits)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ qty: '5', isNew: false })
  })

  it('points at the field that is wrong', () => {
    const rows = applyEdits([line(1, 10)], editLine(none, 1, { qty: '0', cost: 'free' }))
    expect(rows[0]).toMatchObject({ value: null, qtyError: expect.any(String) as string, costError: expect.any(String) as string })
  })
})

describe('a receipt', () => {
  const lines = [line(1, 10, 4), line(2, 20, 20), line(3, 30)]

  it('starts with everything pending and leaves out the complete lines', () => {
    expect(receiptLines(lines, new Map()).map((row) => [row.productId, row.qty])).toEqual([[1, 6], [3, 30]])
  })

  it('takes 0 or an empty field as nothing arrived, and rejects more than is pending', () => {
    const rows = receiptLines(lines, new Map([[1, ''], [3, '31']]))
    expect(rows[0]).toMatchObject({ qty: 0, error: null })
    expect(rows[1]).toMatchObject({ qty: null, error: 'Only 30 pending.' })
  })
})

it('describes what somebody else changed', () => {
  const order = (status: Order['status'], lines: OrderLine[]) => ({ status, lines }) as Order
  expect(describeChanges(order('Draft', [line(1, 10), line(2, 5), line(3, 1)]), order('Approved', [line(1, 12), line(3, 1, 0, 3), line(4, 8)]))).toEqual([
    'Its status went from draft to approved.',
    'SKU-1 went from 10 to 12 units.',
    'SKU-3 went from $2.50 to $3.00 each.',
    'SKU-4 was added with 8 units.',
    'SKU-2 was removed.',
  ])
})
