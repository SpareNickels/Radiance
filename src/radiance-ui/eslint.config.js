import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'dist-demo']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // A leading underscore marks a parameter that is kept to match an interface.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],

      // Only matters for Vite's hot reload while developing (a file that exports a constant next to a component
      // reloads the whole page instead of just the component). Not a correctness rule, and these files share
      // small constants on purpose.
      'react-refresh/only-export-components': 'off',

      // The React Compiler rules from eslint-plugin-react-hooks 7 are stricter than the code was written for: the
      // "latest value in a ref" pattern and state set inside an effect are used on purpose in the canvas modules.
      // They stay visible as warnings (the check script caps how many there may be), so new ones fail the build
      // until the count is lowered on purpose.
      'react-hooks/refs': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/use-memo': 'warn',
    },
  },
])
