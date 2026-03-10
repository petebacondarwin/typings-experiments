import { getValue } from "@typings-experiments/library";

export async function main(kv: KVNamespace) {
  const result = await getValue(kv, "my-key");
  console.log(result);
}
