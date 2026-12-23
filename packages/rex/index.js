// The API over wasm-bindgen's bindings, once node.js or browser.js has loaded the WebAssembly.
import * as wasm from "./rex_wasm.js";

/** The compiler counts UTF-8 bytes. Returns a function from those to indexes in the string. */
function indexes(source) {
	const bytes = new TextEncoder().encode(source);
	if (bytes.length === source.length) return (at) => at; // all ASCII
	const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
	return (at) => decoder.decode(bytes.subarray(0, at)).length;
}

function diagnostics(source, list) {
	const index = indexes(source);
	return list.map((d) => ({ ...d, start: index(d.start), end: index(d.end) }));
}

export function compile(source, { domain = "" } = {}) {
	try {
		return wasm.compile(source, domain);
	} catch (error) {
		throw typeof error === "string" ? new SyntaxError(error) : error;
	}
}

export function check(source, { domain = "" } = {}) {
	return diagnostics(source, wasm.check(source, domain));
}

export function parse(source) {
	const { ast, errors } = wasm.parse(source);
	return { ast, errors: diagnostics(source, errors) };
}

export function run(source, { domain = "", gas = 0 } = {}) {
	return wasm.run(source, domain, BigInt(gas));
}
