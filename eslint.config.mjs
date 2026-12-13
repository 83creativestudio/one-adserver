import { defineConfig } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';

export default defineConfig([
  ...nextVitals,
  // Keep the existing Modernize layout diagnostics visible during its migration.
  {
    files: ['src/app/*/layout/**/*.tsx'],
    rules: {
      'react-hooks/static-components': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    files: ['src/app/*/users/page.tsx', 'src/app/components/adserver/ResourcePage.tsx'],
    rules: { 'react-hooks/set-state-in-effect': 'warn' },
  },
]);
