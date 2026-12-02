import { expect, it } from 'vitest'
import { installFailureCause } from './installFailureCause'

it('explains a missing Node.js: the service does not load the shell, so fnm or nvm are not on its PATH', () => {
  const cause = installFailureCause('pi: pi --version failed: env: node: No such file or directory')
  expect(cause?.cause).toBe(
    'pi can’t find Node.js in the service’s environment. The service doesn’t load your shell setup, so Node installed through fnm or nvm isn’t on its PATH.',
  )
  expect(cause?.fix).toContain('~/.local/bin')
  expect(cause?.fix).toContain('absolute Node path')
  expect(cause?.restart).toBe(true)
  expect(installFailureCause('/usr/bin/env: ‘node’: No such file or directory')?.cause).toBe(
    cause?.cause,
  )
})

it('maps pi, the Linux user session, the keyring and the network to a cause and a fix', () => {
  expect(installFailureCause('Install pi to set up the Phosphor service.')?.cause).toMatch(
    /can’t find pi/,
  )
  expect(installFailureCause('spawn pi ENOENT')?.cause).toMatch(/can’t find pi/)
  const linger = installFailureCause('systemctl --user: Failed to connect to bus: No medium found')
  expect(linger?.fix).toContain('loginctl enable-linger $USER')
  expect(installFailureCause('systemctl --user: no user session')?.fix).toContain(
    'loginctl enable-linger',
  )
  expect(installFailureCause('The system keyring is locked.')?.cause).toMatch(/keyring/)
  expect(installFailureCause('getaddrinfo ENOTFOUND releases.example')?.cause).toMatch(
    /couldn’t download/,
  )
  expect(installFailureCause('fetch failed')?.fix).toMatch(/internet connection/)
})

it('leaves anything it does not know to the installer’s own text', () => {
  expect(installFailureCause('setup: disk full')).toBeNull()
})

it('says a missing release is missing, without network or proxy advice', () => {
  const missing = installFailureCause(
    'Release not found: no Phosphor service release for this computer is published yet.',
  )
  expect(missing?.cause).toBe('No Phosphor service release for this computer yet.')
  expect(missing?.fix).not.toMatch(/proxy|internet|network/i)
})

it('matches the Linux installer’s own text for a missing systemd user manager', () => {
  expect(installFailureCause('The systemd user service manager is unavailable.')?.fix).toContain(
    'loginctl enable-linger $USER',
  )
})
