import type { KVNamespace } from "@typings-experiments/typings";

export async function getValue(kv: KVNamespace, key: string): Promise<string | null> {
  return kv.get(key, "text");
}
