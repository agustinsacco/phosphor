import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'

const rendererFiles = [
  'apps/desktop/src/**/*.{ts,tsx}',
  'apps/desktop/test/renderer/**/*.{ts,tsx}',
  'libs/client-ui/src/**/*.{ts,tsx}',
  'apps/web/src/**/*.{ts,tsx}',
]

// `x['name']` and x[`name`] name the same key as `x.name`.
function keyIs(property, name) {
  if (property.type === 'Literal') return property.value === name
  return (
    property.type === 'TemplateLiteral' &&
    property.expressions.length === 0 &&
    property.quasis[0]?.value.cooked === name
  )
}

// no-restricted-syntax must stay an error for prompt; this separate rule stages
// the nested RPC escape hatch as a warning, including computed literal access.
const phosphor = {
  rules: {
    'no-raw-pi-command': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { rawRpc: 'Use piCall()/piCallOk() from @/lib/rpc to handle RPC failures.' },
      },
      create(context) {
        // `(window as X).phosphor!.piCommand` is the same access: see through TS wrappers.
        function unwrap(node) {
          while (
            node.type === 'TSAsExpression' ||
            node.type === 'TSNonNullExpression' ||
            node.type === 'TSSatisfiesExpression'
          )
            node = node.expression
          return node
        }
        function memberNamed(node, name) {
          node = unwrap(node)
          return (
            node.type === 'MemberExpression' &&
            (node.computed
              ? keyIs(node.property, name)
              : node.property.type === 'Identifier' && node.property.name === name)
          )
        }
        return {
          MemberExpression(node) {
            if (
              memberNamed(node, 'piCommand') &&
              memberNamed(node.object, 'phosphor') &&
              unwrap(unwrap(node.object).object).type === 'Identifier' &&
              unwrap(unwrap(node.object).object).name === 'window'
            ) {
              context.report({ node, messageId: 'rawRpc' })
            }
          },
        }
      },
    },
    // A phone and a wide browser are one client at two widths (Platform.test.ts),
    // so only layout may tell them apart. Building a platform is not a read.
    'form-factor-in-layout': {
      meta: {
        type: 'problem',
        schema: [],
        messages: {
          formFactor:
            'Only components/, platform/ and shell/ read the form factor. Choose behaviour by a Platform capability; take layout from a primitive or the shell.',
        },
      },
      create(context) {
        const named = (key, computed) =>
          computed
            ? keyIs(key, 'formFactor')
            : key.type === 'Identifier' && key.name === 'formFactor'
        return {
          MemberExpression(node) {
            if (named(node.property, node.computed))
              context.report({ node, messageId: 'formFactor' })
          },
          'ObjectPattern > Property'(node) {
            if (named(node.key, node.computed)) context.report({ node, messageId: 'formFactor' })
          },
        }
      },
    },
  },
}

// An unawaited promise loses its rejection: the IPC failures fixed in the
// engineering review started this way. no-floating-promises and
// no-misused-promises run in oxlint's type-aware pass (.oxlintrc.json), about
// 20x faster than typed ESLint; oxlint-suppressions.json is their one-way
// ratchet. ESLint stays syntax-only, so it never builds a TypeScript program.

export default tseslint.config(
  {
    ignores: [
      '**/out/**',
      'libs/pi-extensions/brain-ext/**',
      'dist/**',
      '**/node_modules/**',
      '**/release/**',
      '.claude/**',
      '.phosphor/**',
      '.pidex/**',
      'apps/site/.astro/**',
      'apps/site/dist/**',
      'apps/host/dist/**',
      'apps/control/dist/**',
      'apps/web/dist/**',
      'apps/mobile/webview/dist/**',
      'apps/site/shots-raw/**',
      'apps/site/test-results/**',
      'apps/site/playwright-report/**',
      '**/*.cjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },
  {
    files: rendererFiles,
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      // Warnings are an inventory for app owners, not a cleanup or a CI budget.
      'react-hooks/exhaustive-deps': 'warn',
      // Electron overrides window.prompt to throw "prompt() is not supported."
      // — every renderer prompt must go through promptText (stores/prompt.ts).
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='window'][property.name='prompt']",
          message:
            'window.prompt throws in Electron. Use promptText()/presentText() from @/stores/prompt.',
        },
        // Radii stay tight (docs/style-guide.md#tokens): rounded-md for rows
        // and cards, rounded-lg for dialogs, rounded-composer for the composer.
        ...['Literal[value=/RE/]', 'TemplateElement[value.raw=/RE/]'].map((selector) => ({
          selector: selector.replace('RE', String.raw`\brounded(-[a-z]{1,2})?-[23]?xl\b`),
          message:
            'rounded-xl and larger are too round for Phosphor. Use rounded-md (rows, cards) or rounded-lg (dialogs).',
        })),
      ],
    },
  },
  {
    files: rendererFiles,
    // Tests mock window.confirm on purpose; enforce app choices in production.
    ignores: ['**/*.test.{ts,tsx}', 'apps/desktop/test/renderer/**'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'confirm',
          message: 'Use an in-app confirmation dialog instead of window.confirm.',
        },
      ],
    },
  },
  {
    files: rendererFiles,
    ignores: [
      // The wrapper owns envelope handling; tests deliberately mock the raw API.
      'libs/client-ui/src/lib/rpc.ts',
      '**/*.test.{ts,tsx}',
      'apps/desktop/test/renderer/**',
    ],
    plugins: { phosphor },
    rules: { 'phosphor/no-raw-pi-command': 'error' },
  },
  {
    // Features, navigation and stores choose by capability; primitives, the
    // platform and the shells own layout, so only they read the form factor.
    files: ['libs/client-ui/src/**/*.{ts,tsx}'],
    ignores: [
      'libs/client-ui/src/components/**',
      'libs/client-ui/src/platform/**',
      'libs/client-ui/src/shell/**',
    ],
    plugins: { phosphor },
    rules: { 'phosphor/form-factor-in-layout': 'error' },
  },
  {
    files: ['apps/desktop/electron/**/*.ts'],
    ignores: ['**/*.test.ts', 'apps/desktop/electron/pi/session-mutation.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@phosphor/session-runtime/pi/session-writer',
              message: 'Use session-mutation to hold the Desktop owner path lock.',
            },
          ],
        },
      ],
    },
  },
  {
    // The Host runs under plain Node: no Electron, no native Desktop modules,
    // and the libraries only through their package subpaths. boundary.test.ts
    // also checks that each subpath is exported.
    files: ['apps/host/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['electron', 'electron-store', 'electron-updater', 'node-pty'].map((name) => ({
            name,
            message: 'The Host runs under plain Node, without Electron or Desktop modules.',
          })),
          patterns: [
            {
              group: ['@/*', '@shared/*'],
              message: 'Import libraries as @phosphor/shared/* or @phosphor/session-runtime/*.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['libs/remote-api/src/**/*.ts'],
    ignores: ['**/*.test.ts', '**/__fixtures__/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\./(?!\\./)|@phosphor/(?:shared|host-client)/).+',
              message: 'Remote API may import only its own modules, shared and host-client.',
            },
          ],
          paths: [
            '@phosphor/shared/browser-image-clipboard',
            '@phosphor/shared/download',
            '@phosphor/shared/host-protocol-testing',
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          globals: [
            'document',
            'window',
            'localStorage',
            'location',
            'navigator',
            'Blob',
            'BroadcastChannel',
            'Notification',
          ],
          checkGlobalObject: true,
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'URL', property: 'createObjectURL' },
        { object: 'URL', property: 'revokeObjectURL' },
      ],
    },
  },
  {
    // Maintainer scripts run under plain Node (no tsconfig project).
    files: [
      'tools/scripts/**/*.mjs',
      'apps/desktop/scripts/**/*.mjs',
      'apps/host/scripts/**/*.mjs',
      'apps/control/scripts/**/*.mjs',
      'apps/site/scripts/**/*.mjs',
    ],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
  },
)
