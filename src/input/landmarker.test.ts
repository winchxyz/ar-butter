/**
 * The scope predicate, gated against the scopes as MEASURED rather than as read.
 *
 * This is the small half of the defect that shipped twice in two days. The big
 * half — that nothing in the suite ever loaded what `vite build` produced — is
 * `artefactLoad.test.ts`, and it is the one that would have caught either
 * regression on its own. This file is here because the decision is arithmetic
 * over two globals and arithmetic should be run (habit 9), and because the
 * table below is the measurement and belongs somewhere it cannot rot.
 *
 * Taken in Chrome 2026-08-13 by posting `typeof` out of a blob worker of each
 * kind, main thread included:
 *
 *   scope           document   importScripts   calling it   useModule
 *   main thread     object     undefined       n/a          false
 *   module worker   undefined  FUNCTION        TypeError    TRUE
 *   classic worker  undefined  FUNCTION        ok           false
 *
 * The middle column is the trap: both workers HAVE importScripts. Every
 * predicate that reads it without calling it is a constant.
 */
import { describe, it, expect } from 'vitest'
import { usesModuleRuntime, type LoaderScope } from './landmarker'

/** A classic worker: importScripts is a function and it runs the script. */
function classicWorker(calls: string[]): LoaderScope {
  return {
    importScripts: (url: string) => {
      calls.push(url)
    },
  }
}

/** A module worker: importScripts is a function and calling it throws. */
function moduleWorker(calls: string[]): LoaderScope {
  return {
    importScripts: (url: string) => {
      calls.push(url)
      throw new TypeError("Failed to execute 'importScripts' on 'WorkerGlobalScope': Module scripts…")
    },
  }
}

/** The main thread: a document, and no importScripts at all. */
function mainThread(): LoaderScope {
  return { document: {} }
}

describe('usesModuleRuntime', () => {
  it('reads the main thread as classic, without calling anything', () => {
    const calls: string[] = []
    expect(usesModuleRuntime({ ...mainThread(), ...classicWorker(calls) })).toBe(false)
    // document wins outright: on the main thread tasks-vision injects a <script>
    // tag, which is the classic build, whatever else is defined.
    expect(calls).toEqual([])
  })

  it('reads a classic worker as classic', () => {
    const calls: string[] = []
    expect(usesModuleRuntime(classicWorker(calls))).toBe(false)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(/^data:text\/javascript,/)
  })

  it('reads a module worker as module, and only the CALL separates it', () => {
    const calls: string[] = []
    const mod = moduleWorker(calls)
    const classicCalls: string[] = []
    const classic = classicWorker(classicCalls)

    // The two scopes are indistinguishable by inspection…
    expect(typeof mod.document).toBe(typeof classic.document)
    expect(typeof mod.importScripts).toBe(typeof classic.importScripts)
    // …and opposite by behaviour.
    expect(usesModuleRuntime(mod)).toBe(true)
    expect(usesModuleRuntime(classic)).toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('is false for the predicate that shipped, in every scope there is', () => {
    // The exact expression from 3165761, kept as a value so the claim "it is a
    // constant" is executed rather than asserted in a comment. It was correct
    // for production and wrong for dev, which is how it survived review.
    const shipped = (s: LoaderScope): boolean =>
      typeof s.document === 'undefined' && typeof s.importScripts === 'undefined'
    for (const scope of [mainThread(), classicWorker([]), moduleWorker([])]) {
      expect(shipped(scope)).toBe(false)
    }
    // And the predicate it replaced was a constant the other way in both workers.
    const before = (s: LoaderScope): boolean => typeof s.document === 'undefined'
    expect(before(classicWorker([]))).toBe(true) // wrong: the artefact died here
    expect(before(moduleWorker([]))).toBe(true) // right, by accident
  })

  it('treats a scope with no importScripts at all as module', () => {
    // Not a scope this project has met — no browser removes it — but the branch
    // exists and a caller in a bare realm should get the import path, not a
    // classic loader it cannot execute.
    expect(usesModuleRuntime({})).toBe(true)
  })
})
