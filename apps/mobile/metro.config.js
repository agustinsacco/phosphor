/* global require, module */
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: Metro and Jest load this file with require(). */
// Metro for the mobile app domain. Repository code is limited to the shared
// packages in metro.boundary.js; everything else resolves from apps/mobile.
const { getDefaultConfig } = require('expo/metro-config')
const path = require('node:path')
const { appRoot, resolveMobileRequest, watchFolders } = require('./metro.boundary')

const config = getDefaultConfig(appRoot)

config.watchFolders = [...watchFolders]
config.resolver.nodeModulesPaths = [path.join(appRoot, 'node_modules')]
config.resolver.resolveRequest = resolveMobileRequest

module.exports = config
