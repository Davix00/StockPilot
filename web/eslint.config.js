import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'
import noVisibleText from './eslint-rules/no-visible-text.js'

export default defineConfig(
  globalIgnores(['dist', 'captures', 'test-results', 'playwright-report']),
  js.configs.recommended,
  tseslint.configs.strict,
  reactHooks.configs.flat.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['**/mocks/**', '**/test/**'], message: 'Mocks are for development and tests only.' }] },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/i18n/{en,es}.tsx'],
    plugins: { stockpilot: { rules: { 'no-visible-text': noVisibleText } } },
    rules: { 'stockpilot/no-visible-text': 'error' },
  },
  {
    // A text may need in one language a figure that the other leaves out.
    files: ['src/i18n/{en,es}.tsx'],
    rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] },
  },
)
