import { getValue } from "@typings-experiments/library";
export async function main(kv) {
    const result = await getValue(kv, "my-key");
    console.log(result);
}
//# sourceMappingURL=index.js.map