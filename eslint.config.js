// Flat ESLint config template (install eslint + typescript-eslint as devDeps to enable `eslint .`)
export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'public/assets/aistudio/**'],
  },
  {
    files: ['src/**/*.{ts,tsx,js,mjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      'no-undef': 'off',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'prefer-const': 'warn',
    },
  },
];
