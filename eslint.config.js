import js from '@eslint/js';

export default [
  { ignores: ['gen/**', 'node_modules/**', 'app/dashboard/dist/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        console: 'readonly',
        process: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    // The screen runs in a browser.
    files: ['app/dashboard/**/*.js'],
    languageOptions: { globals: { fetch: 'readonly', document: 'readonly' } },
  },
];
