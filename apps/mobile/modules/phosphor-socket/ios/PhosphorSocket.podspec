Pod::Spec.new do |s|
  s.name           = 'PhosphorSocket'
  s.version        = '0.1.0'
  s.summary        = 'Origin-free WebSocket for Phosphor Host streams'
  s.description    = 'URLSessionWebSocketTask with an ephemeral session and default TLS trust.'
  s.license        = 'MIT'
  s.author         = 'Phosphor'
  s.homepage       = 'https://phosphor.saccolabs.com'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
  s.source_files = "**/*.{h,m,swift}"
end
