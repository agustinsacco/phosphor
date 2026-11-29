import * as LocalAuthentication from 'expo-local-authentication'
import { platformLocalAuth } from '../src/native/expo-device-ports'

it('asks the OS for strong biometrics with no passcode fallback', async () => {
  const authenticate = jest.spyOn(LocalAuthentication, 'authenticateAsync')
  authenticate.mockResolvedValue({ success: true })
  try {
    expect(await platformLocalAuth.authenticate('Approve')).toEqual({ success: true })
    expect(authenticate).toHaveBeenCalledWith(
      expect.objectContaining({ disableDeviceFallback: true, biometricsSecurityLevel: 'strong' }),
    )
  } finally {
    authenticate.mockRestore()
  }
})
