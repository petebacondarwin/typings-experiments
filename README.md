# TypeScript Ambient Type Mismatch Reproduction

This repo reproduces a real-world TypeScript error that occurs in pnpm monorepos when
a library's compiled `.d.ts` references a type from a specific module, but the consumer
provides its own ambient version of that type with a slightly different shape.

## The Error

```
Argument of type 'KVNamespace<string>' is not assignable to parameter of type
  'import(".../@cloudflare/workers-types/index").KVNamespace<string>'.
  Types of property 'get' are incompatible.
    Type '...' is not assignable to type '...'.
      Types of parameters 'options' and 'type' are incompatible.
        Type '"stream"' has no properties in common with type 'Partial<KVNamespaceGetOptions<undefined>>'.
```

## Project Structure

```
packages/
  typings/    — Module that exports KVNamespace (simulates @cloudflare/workers-types)
  library/    — Imports KVNamespace from typings and exports a function using it
  client/     — Declares its own ambient KVNamespace and calls the library function
```

## Root Cause

Two factors combine to produce the error:

### 1. Module export vs ambient declaration

`@cloudflare/workers-types` ships an `index.ts` with `export interface KVNamespace`
(module exports) alongside an `index.d.ts` with ambient declarations (no `export`).

When a library imports from the module entry and compiles, its emitted `.d.ts` locks in
a reference to the specific module:

```ts
// library/dist/index.d.ts (compiled output)
import type { KVNamespace } from "@typings-experiments/typings";
export declare function getValue(kv: KVNamespace, key: string): Promise<string | null>;
```

The consumer (client) declares its own ambient `KVNamespace` — a global interface with
no module association. TypeScript sees these as originating from different places and
falls through to a structural comparison of the two interfaces.

### 2. Overload mismatch (version skew)

If the structural comparison were to succeed, the error would not occur. But the
client's ambient `KVNamespace` differs from the library's version — specifically, it is
missing the batch `get(key: Array<Key>, ...)` overloads that were added in a newer
version of `@cloudflare/workers-types`.

When TypeScript structurally compares the `get` property's call signatures, the client's
interface has fewer overloads and cannot satisfy all the overloads in the target type.
TypeScript matches overloads positionally, so the missing batch overloads cause later
overloads to shift position, producing confusing errors like comparing `type: "stream"`
against `options?: Partial<KVNamespaceGetOptions<undefined>>`.

## Reproducing the Error

```sh
pnpm install
pnpm build
```

The `client` package will fail with the type error.

## How This Happens in Practice

1. A library depends on `@cloudflare/workers-types@X` and uses `KVNamespace` in its
   public API. Its compiled `.d.ts` output references the module.

2. A consumer (e.g., a Cloudflare Worker app) has its own ambient `KVNamespace` type —
   either hand-written, from a different version of `@cloudflare/workers-types`, or
   injected via `types` in `tsconfig.json`.

3. The two `KVNamespace` interfaces differ slightly (e.g., newer batch overloads exist
   in the library's version but not in the consumer's).

4. When the consumer passes a `KVNamespace` value to the library function, TypeScript
   rejects it because the ambient type is not structurally assignable to the module type.

## Possible Fixes

- **Align versions**: Ensure the consumer uses the same version of
  `@cloudflare/workers-types` as the library.
- **Use ambient types in the library**: If the library references `KVNamespace` as an
  ambient global (via `types` in `tsconfig.json`) rather than importing from the module,
  the compiled `.d.ts` will emit a bare `KVNamespace` reference. Any ambient
  `KVNamespace` in the consumer will satisfy it without structural comparison.
- **Re-export an opaque type**: Have the library re-export the `KVNamespace` type so
  consumers can import and use the exact same type.
