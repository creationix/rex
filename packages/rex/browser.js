import init from "./rex_wasm.js";

await init({ module_or_path: new URL("./rex_wasm_bg.wasm", import.meta.url) });

export * from "./index.js";
