/**
 * @jest-environment node
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { SHARED_PACKAGES, appRoot } from '../metro.boundary'

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'))

/** npm dependencies of the shared packages; Metro resolves these from apps/mobile. */
const libraryDependencies = Object.values(SHARED_PACKAGES).flatMap((root) =>
  Object.entries<string>(json(path.join(root, 'package.json')).dependencies ?? {}).filter(
    ([name]) => !name.startsWith('@phosphor/'),
  ),
)

describe('shared package dependencies', () => {
  it('are declared by apps/mobile at the same range', () => {
    const { dependencies } = json(path.join(appRoot, 'package.json'))
    expect(libraryDependencies.length).toBeGreaterThan(0)
    for (const [name, range] of libraryDependencies)
      expect([name, dependencies[name]]).toEqual([name, range])
  })

  it('resolve for tsc through apps/mobile/tsconfig.json paths', () => {
    // Library files are not under apps/mobile, so tsc would not find the app's node_modules.
    const { paths } = json(path.join(appRoot, 'tsconfig.json')).compilerOptions
    for (const [name] of libraryDependencies) expect(Object.keys(paths)).toContain(name)
  })
})
