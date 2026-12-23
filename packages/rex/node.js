import { readFileSync } from "node:fs";
import { initSync } from "./rex_wasm.js";

initSync({ module: readFileSync(new URL("./rex_wasm_bg.wasm", import.meta.url)) });

export * from "./index.js";
