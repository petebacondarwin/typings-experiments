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
- **Use ambient types in the library** (demonstrated on the `fix/use-ambient-types`
  branch): See detailed explanation below.
- **Re-export an opaque type**: Have the library re-export the `KVNamespace` type so
  consumers can import and use the exact same type.

## Fix: Use Ambient Types in the Library

The `fix/use-ambient-types` branch demonstrates this approach. The idea is to prevent
the library's compiled `.d.ts` from referencing a specific module for `KVNamespace`.
Instead, the library consumes `KVNamespace` as an ambient global, so its output emits a
bare type name that any consumer-provided ambient declaration can satisfy.

### What changed

**1. Typings package provides an ambient entry point**

`@cloudflare/workers-types` ships two files: `index.ts` (module exports with `export
interface`) and `index.d.ts` (ambient declarations without `export`). To mirror this,
the typings package now has both:

- `index.ts` — module exports (`export interface KVNamespace { ... }`)
- `index.d.ts` — ambient declarations (`interface KVNamespace { ... }`)

The `types` field in `package.json` points to `index.d.ts`, which is what TypeScript
resolves when the package is listed in `compilerOptions.types`.

**2. Library uses ambient types instead of module imports**

Before (broken):

```ts
// library/src/index.ts
import type { KVNamespace } from "@typings-experiments/typings";

export async function getValue(kv: KVNamespace, key: string): Promise<string | null> {
  return kv.get(key, "text");
}
```

After (fixed):

```ts
// library/src/index.ts — no import, KVNamespace is an ambient global
export async function getValue(kv: KVNamespace, key: string): Promise<string | null> {
  return kv.get(key, "text");
}
```

```jsonc
// library/tsconfig.json — ambient types injected via compilerOptions
{
  "compilerOptions": {
    "types": ["@typings-experiments/typings"]
  }
}
```

### Why this works

The compiled output changes from:

```ts
// BEFORE: library/dist/index.d.ts — locks in a module reference
import type { KVNamespace } from "@typings-experiments/typings";
export declare function getValue(kv: KVNamespace, key: string): Promise<string | null>;
```

to:

```ts
// AFTER: library/dist/index.d.ts — bare ambient reference
export declare function getValue(kv: KVNamespace, key: string): Promise<string | null>;
```

With a bare `KVNamespace` reference, TypeScript resolves it against whatever ambient
`KVNamespace` declaration exists in the consumer's compilation context. There is no
module-scoped type to compare against, so TypeScript uses the consumer's own ambient
declaration directly — no structural comparison of complex overloaded interfaces is
needed. This means version differences in the overload sets (e.g., missing batch
`get(key: Array<Key>, ...)` overloads) no longer cause type errors.

### Trade-offs

- The library no longer controls which version of `KVNamespace` it compiles against at
  the consumer's site. If a consumer's ambient `KVNamespace` is missing methods the
  library actually calls at runtime, TypeScript won't catch it.
- The library's public API is less self-documenting — the `KVNamespace` type is implicit
  rather than an explicit import that tools can follow.
