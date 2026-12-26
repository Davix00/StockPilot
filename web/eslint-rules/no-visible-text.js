// Every text a person reads comes from the dictionaries in src/i18n. This finds the ones written in place.

const LETTERS = /\p{L}/u
/** Two words in a row: a sentence, not a key, a status or a path. */
const SENTENCE = /\p{L}[\p{L}\p{P}]*\s+\p{L}/u
const BRAND = /^\s*(Stock|Pilot|StockPilot)\s*$/

const VISIBLE_NAMES = new Set(['label', 'title', 'placeholder', 'alt', 'note', 'head', 'loading', 'help', 'aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext'])
/** Attributes whose words are for the browser, not for people. */
const TECHNICAL_NAMES = new Set(['className', 'd', 'viewBox', 'transform', 'points', 'rel', 'autoComplete', 'style'])

const nameOf = (node) => (node.type === 'JSXAttribute' ? node.name.name : (node.key?.name ?? node.key?.value))

/** Functions that take a selector or a media query. */
const SELECTORS = new Set(['matchMedia', 'useMediaQuery', 'closest', 'matches', 'querySelector', 'querySelectorAll'])

/** Where a text ends up: shown to a person, used by the program, or not known. */
function destination(node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    switch (parent.type) {
      case 'ConditionalExpression':
        if (parent.test === child) return 'program'
        break
      case 'LogicalExpression':
      case 'TemplateLiteral':
      case 'TSAsExpression':
        break
      case 'BinaryExpression':
        if (parent.operator !== '+') return 'program'
        break
      case 'JSXExpressionContainer':
        if (parent.parent.type !== 'JSXAttribute') return 'person'
        break
      case 'JSXAttribute':
      case 'Property':
        if (child === parent.key) return 'program'
        if (VISIBLE_NAMES.has(nameOf(parent))) return 'person'
        return TECHNICAL_NAMES.has(nameOf(parent)) ? 'program' : 'unknown'
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration':
      case 'TSLiteralType':
        return 'program'
      case 'CallExpression':
        return SELECTORS.has(parent.callee.property?.name ?? parent.callee.name) ? 'program' : 'unknown'
      case 'NewExpression':
        // Thrown for developers; the person sees the text of the error page.
        return /Error$/.test(parent.callee.name ?? '') ? 'program' : 'unknown'
      default:
        return 'unknown'
    }
  }
  return 'unknown'
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: { text: 'Visible text "{{text}}" belongs in the dictionaries of src/i18n.' },
  },
  create(context) {
    const report = (node, text) => context.report({ node, messageId: 'text', data: { text: text.trim() } })
    const check = (node, text) => {
      if (!LETTERS.test(text) || BRAND.test(text)) return
      const where = destination(node)
      if (where === 'person' || (where === 'unknown' && SENTENCE.test(text))) report(node, text)
    }
    return {
      JSXText(node) {
        if (LETTERS.test(node.value) && !BRAND.test(node.value)) report(node, node.value)
      },
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw)
      },
    }
  },
}
