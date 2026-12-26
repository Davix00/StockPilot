import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, it } from 'vitest'
import rule from './no-visible-text.js'

RuleTester.describe = describe
RuleTester.it = it
const errors = [{ messageId: 'text' }]

new RuleTester({ languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } } }).run('no-visible-text', rule, {
  valid: [
    '<h1>{t.title}</h1>',
    '<td className="num muted">{row.sku}: {int(row.qty)}</td>',
    "<div className={stale ? 'table-scroll stale' : 'table-scroll'} aria-busy={stale} />",
    "<p>{status === 'Draft' && t.next}</p>",
    "updateParams({ status: 'Draft' })",
    "throw new Error('The sample has no such product.')",
    "event.target.closest('a, button')",
    '<Link to={`/products/${id}`}>{sku}</Link>',
    '<span>Stock<b>Pilot</b></span>',
  ],
  invalid: [
    { code: '<h1>Orders</h1>', errors },
    { code: '<input placeholder="SKU" />', errors },
    { code: "<p>{open ? t.open : 'Closed'}</p>", errors },
    { code: '<p>{`${n} lines`}</p>', errors },
    { code: '<img alt={`Photo ${n}`} />', errors },
    { code: "const column = { head: 'Units', cell }", errors },
    { code: "setDone('Order approved.')", errors },
  ],
})
