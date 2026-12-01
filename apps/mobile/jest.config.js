/* global require, module, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: Metro and Jest load this file with require(). */
const path = require('node:path')

const repoRoot = path.resolve(__dirname, '../..')
const expoPreset = require('jest-expo/jest-preset')

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testPathIgnorePatterns: [
    '/node_modules/',
    '/dist/',
    '/.expo/',
    '/ios/',
    '/android/',
    '/webview/',
  ],
  testMatch: ['<rootDir>/test/**/*.test.{ts,tsx,js}'],
  // Metro handles ESM dependencies; Jest must transform them.
  transformIgnorePatterns: expoPreset.transformIgnorePatterns.map((pattern) =>
    pattern.startsWith('/node_modules/(?!(')
      ? pattern.replace('(?!(', '(?!(@noble|typebox|')
      : pattern,
  ),
  transform: {
    ...expoPreset.transform,
    '\\.mjs$': [
      expoPreset.transform['\\.[jt]sx?$'][0],
      {
        // Convert modules only; the RN preset's object-spread transform can shadow global Object.
        babelrc: false,
        configFile: false,
        plugins: [
          require.resolve('@babel/plugin-transform-export-namespace-from'),
          require.resolve('@babel/plugin-transform-modules-commonjs'),
        ],
      },
    ],
  },
  moduleNameMapper: {
    // Expo's tsconfig alias compiles the import to the package directory. Resolve its ESM entry.
    '^typebox$': path.join(__dirname, 'node_modules/typebox/build/index.mjs'),

    '^@phosphor/shared/(.*)$': path.join(repoRoot, 'libs/shared/src/$1'),
    '^@phosphor/host-client/(.*)$': path.join(repoRoot, 'libs/host-client/src/$1'),
    '^@phosphor/remote-api$': path.join(repoRoot, 'libs/remote-api/src/index.ts'),
    '^@phosphor/remote-api/(.*)$': path.join(repoRoot, 'libs/remote-api/src/$1'),
  },
}
