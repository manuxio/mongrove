// ESLint flat config for Mongrove.
import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import prettier from 'eslint-config-prettier'
import i18next from 'eslint-plugin-i18next'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// JSX attributes that never carry user-visible text. The plugin replaces its defaults
// when this list is given, so they are repeated here.
const nonTextJsxAttributes = [
  'className',
  'styleName',
  'style',
  'type',
  'key',
  'id',
  'width',
  'height',
  'role',
  'name',
  'value',
  'htmlFor',
  'href',
  'src',
  'rel',
  'target',
  'lang',
  'dir',
  'method',
  'accept',
  'autoComplete',
  'inputMode',
  'form',
  'pattern',
  'tabIndex',
  'variant',
  'size',
  'data-.*',
  // aria-* attributes reference ids or states; the ones that hold text stay checked.
  'aria-(?!label$|description$|roledescription$|valuetext$|placeholder$).*'
]

export default defineConfig(
  globalIgnores(['out/', 'dist/', 'release/', 'node_modules/', 'coverage/', 'docs/', 'build/']),

  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error'
    },
    rules: {
      // CLAUDE.md: never evaluate user input as code.
      'no-eval': 'error',
      'no-new-func': 'error',
      'no-implied-eval': 'off',
      '@typescript-eslint/no-implied-eval': 'error',
      // CLAUDE.md: no `any` unless justified (use an eslint-disable comment with a reason).
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }
      ]
    }
  },

  // Plain JavaScript files (this config, scripts) are not part of any tsconfig.
  {
    files: ['**/*.{js,cjs,mjs}'],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      // disableTypeChecked turns this off; keep the core rule instead.
      'no-implied-eval': 'error'
    }
  },

  // Node side: main process, preload, configuration files and scripts.
  {
    files: [
      'src/main/**',
      'src/server/**',
      'src/preload/**',
      '*.{js,ts,cjs,mjs}',
      'scripts/**',
      'tests/**'
    ],
    languageOptions: {
      globals: { ...globals.node }
    }
  },

  // Renderer: browser globals and React hooks rules.
  {
    files: ['src/renderer/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: {
      globals: { ...globals.browser }
    },
    rules: {
      // Mongrove does not use the React Compiler; TanStack hooks are fine as they are.
      'react-hooks/incompatible-library': 'off',
      // Server mode can be served over plain HTTP, where these secure-context APIs are missing.
      'no-restricted-properties': [
        'error',
        {
          object: 'crypto',
          property: 'randomUUID',
          message: 'Use randomId() from @renderer/lib/random-id (works outside secure contexts).'
        },
        {
          object: 'navigator',
          property: 'clipboard',
          message: 'Use copyText() from @renderer/lib/clipboard (works outside secure contexts).'
        }
      ]
    }
  },

  // CLAUDE.md i18n rule: no literal user-visible text in JSX markup or text attributes.
  {
    files: ['src/renderer/**/*.tsx'],
    ignores: ['**/*.test.tsx'],
    plugins: { i18next },
    rules: {
      'i18next/no-literal-string': [
        'error',
        {
          mode: 'jsx-only',
          'jsx-attributes': { exclude: nonTextJsxAttributes },
          message: 'Literal text in JSX: use a translation key (t(...))'
        }
      ]
    }
  },

  // Must stay last: turns off rules that conflict with Prettier.
  prettier
)
