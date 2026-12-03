import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import react from '@astrojs/react';
import { defineConfig } from 'astro/config';
import awsAmplify from 'astro-aws-amplify';
import { loadEnv } from 'vite';

const rootDir = dirname(fileURLToPath(import.meta.url));
const monorepoRoot = join(rootDir, '../..');
const authEnvNames = [
  'AUTH_ORIGIN',
  'AUTH_SESSION_SECRET',
  'COGNITO_ISSUER',
  'COGNITO_DOMAIN',
  'COGNITO_CLIENT_ID',
];
const localAuthEnv = {
  ...loadEnv('', monorepoRoot, authEnvNames),
  ...loadEnv('', rootDir, authEnvNames),
};
for (const name of authEnvNames) {
  if (localAuthEnv[name]) process.env[name] ??= localAuthEnv[name];
}
const googleCredentials = loadEnv(
  '',
  monorepoRoot,
  'GOOGLE_CREDENTIALS_BASE64',
);
if (googleCredentials.GOOGLE_CREDENTIALS_BASE64) {
  process.env.GOOGLE_CREDENTIALS_BASE64 ??=
    googleCredentials.GOOGLE_CREDENTIALS_BASE64;
}
const uswdsPackages = join(rootDir, '../../node_modules/@uswds/uswds/packages');

export default defineConfig({
  output: 'server',
  security: {
    checkOrigin: false,
    allowedDomains: process.env.AUTH_ORIGIN
      ? [
          {
            hostname: new URL(process.env.AUTH_ORIGIN).hostname,
            protocol: 'https',
          },
        ]
      : [],
  },
  adapter: awsAmplify({ runtimeEnv: authEnvNames }),
  integrations: [mdx(), react()],
  markdown: {
    processor: unified(),
  },
  vite: {
    optimizeDeps: {
      include: ['react', 'react-dom', '@trussworks/react-uswds'],
    },
    css: {
      preprocessorOptions: {
        scss: {
          loadPaths: [uswdsPackages],
          silenceDeprecations: ['import', 'global-builtin', 'if-function'],
          quietDeps: true,
        },
      },
    },
  },
});
