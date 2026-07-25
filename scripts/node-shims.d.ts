/**
 * Minimal ambient declarations for the handful of Node APIs `scripts/` uses.
 *
 * The project deliberately ships no `@types/node`: the game itself never touches
 * a Node builtin, and `tsconfig.json` pins `types` to `vitest/globals` so nothing
 * else leaks into the browser build's global scope. The headless solver does need
 * to read and write level files, so it declares exactly what it uses and no more.
 *
 * If `@types/node` is ever added as a devDependency, delete this file — the real
 * declarations supersede it.
 */

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string, encoding: 'utf8'): void
  export function readdirSync(path: string): string[]
}

declare const process: {
  readonly argv: readonly string[]
  exitCode: number
}
