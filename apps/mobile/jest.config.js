/* global require, module, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: Metro and Jest load this file with require(). */
const path = require('node:path')

const repoRoot = path.resolve(__dirname, '../..')

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '/.expo/', '/ios/', '/android/'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx', '**/*.test.js'],
  moduleNameMapper: {
    '^@phosphor/shared/(.*)$': path.join(repoRoot, 'libs/shared/src/$1'),
    '^@phosphor/host-client/(.*)$': path.join(repoRoot, 'libs/host-client/src/$1'),
  },
}
