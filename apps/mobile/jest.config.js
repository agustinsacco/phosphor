/* global require, module, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: Metro and Jest load this file with require(). */
const path = require('node:path')

const repoRoot = path.resolve(__dirname, '../..')
const expoPreset = require('jest-expo/jest-preset')

/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '/.expo/', '/ios/', '/android/'],
  testMatch: ['<rootDir>/test/**/*.test.{ts,tsx,js}'],
  // @noble/* ship ESM only; Metro handles them, Jest must transform them too.
  transformIgnorePatterns: expoPreset.transformIgnorePatterns.map((pattern) =>
    pattern.startsWith('/node_modules/(?!(') ? pattern.replace('(?!(', '(?!(@noble|') : pattern,
  ),
  moduleNameMapper: {
    '^@phosphor/shared/(.*)$': path.join(repoRoot, 'libs/shared/src/$1'),
    '^@phosphor/host-client/(.*)$': path.join(repoRoot, 'libs/host-client/src/$1'),
  },
}
