Pod::Spec.new do |s|
  s.name = 'PhosphorWebView'
  s.version = '0.1.0'
  s.summary = 'Packaged Phosphor realm and message transport'
  s.license = 'MIT'
  s.author = 'Phosphor'
  s.homepage = 'https://phosphor.saccolabs.com'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WebKit', 'UniformTypeIdentifiers'
  s.source_files = '**/*.swift'
end
