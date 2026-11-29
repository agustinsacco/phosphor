import { expect, it } from 'vitest'
import { USER_SESSION_ENV, serviceSetupEnv } from './session-env'

const env = {
  USER: 'me',
  LOGNAME: 'me',
  LANG: 'C',
  TMPDIR: '/t',
  XDG_RUNTIME_DIR: '/run/user/1000',
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  ELECTRON_RUN_AS_NODE: '1',
}

it('passes the user session to Linux setup so systemctl --user reaches the manager', () => {
  expect(USER_SESSION_ENV).toEqual(['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'])
  expect(serviceSetupEnv(env, 'linux')).toEqual({
    USER: 'me',
    LOGNAME: 'me',
    LANG: 'C',
    TMPDIR: '/t',
    XDG_RUNTIME_DIR: '/run/user/1000',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
  })
})

it('passes no session bus on macOS and never Electron’s own variables', () => {
  expect(serviceSetupEnv(env, 'darwin')).toEqual({
    USER: 'me',
    LOGNAME: 'me',
    LANG: 'C',
    TMPDIR: '/t',
  })
})
