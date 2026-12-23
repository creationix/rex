// Tokenizes with the engine VS Code uses, so these test what the editor shows.
import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { INITIAL, parseRawGrammar, Registry } from "vscode-textmate";
import { createOnigScanner, createOnigString, loadWASM } from "vscode-oniguruma";

const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();
await loadWASM(await Bun.file(createRequire(import.meta.url).resolve("vscode-oniguruma/release/onig.wasm")).arrayBuffer());

const GRAMMARS: Record<string, string> = {
	"source.rex": await read("./syntaxes/rex.tmLanguage.json"),
	"source.rext": await read("./syntaxes/rext.tmLanguage.json"),
	"markdown.rex.codeblock": await read("./syntaxes/rex-markdown.tmLanguage.json"),
	"text.html.markdown": '{"scopeName":"text.html.markdown","patterns":[]}',
};
const registry = new Registry({
	onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
	loadGrammar: async (name) => (GRAMMARS[name] ? parseRawGrammar(GRAMMARS[name], `${name}.json`) : null),
	getInjections: (name) => (name === "text.html.markdown" ? ["markdown.rex.codeblock"] : undefined),
});

/** Each token's text with its scopes, leaving out the ones with only the grammar's own. */
async function tokens(source: string, scope = "source.rex"): Promise<[string, string][]> {
	const grammar = (await registry.loadGrammar(scope))!;
	const out: [string, string][] = [];
	let stack = INITIAL;
	for (const line of source.split("\n")) {
		const result = grammar.tokenizeLine(line, stack);
		stack = result.ruleStack;
		for (const t of result.tokens) out.push([line.slice(t.startIndex, t.endIndex), t.scopes.slice(1).join(" ")]);
	}
	return out;
}
const texts = async (source: string, scope: string) =>
	(await tokens(source)).filter(([, s]) => s.includes(scope)).map(([t]) => t);

test("keywords, literals and types", async () => {
	const all = "when unless for in of do else end break continue return while delete";
	expect(await texts(all, "keyword.control")).toEqual(all.split(" "));
	expect(await texts("true false null none nan inf -inf", "constant.language")).toEqual(
		["true", "false", "null", "none", "nan", "inf", "inf"]);
	expect(await texts("extern mut x: str", "storage")).toEqual(["extern", "mut"]);
	expect(await texts("a and b or c", "keyword.operator.expression")).toEqual(["and", "or"]);
	expect(await texts("x: str | int", "support.type")).toEqual(["str", "int"]);
});

test("a keyword inside a name, after a dot or before a colon is not one", async () => {
	for (const source of ["for-each", "week-end", "a.type", "a.end", "{type: 1 end: 2 in:3}", "nan-count", "sort-in-place"]) {
		expect(await texts(source, "keyword.control")).toEqual([]);
		expect(await texts(source, "storage")).toEqual([]);
		expect(await texts(source, "constant.language")).toEqual([]);
	}
	expect(await texts("[...none]", "constant.language")).toEqual(["none"]);
});

test("numbers", async () => {
	expect(await texts("1 3.14 0xFF 0b1010 2e-3 1..10 x-1 v2", "constant.numeric")).toEqual(
		["1", "3.14", "0xFF", "0b1010", "2e-3", "1", "10", "1"]);
});

test("strings, templates and comments hide what's in them", async () => {
	expect(await texts("\"for\" 'end' // when\n/* do\nend */", "keyword.control")).toEqual([]);
	expect(await texts("`for ${when} end`", "keyword.control")).toEqual(["when"]);
});

test("fenced blocks in Markdown", async () => {
	const scopes = async (lang: string, code: string) =>
		(await tokens(`\`\`\`${lang}\n${code}\n\`\`\`\nfor`, "text.html.markdown")).map(([t, s]) => `${t}:${s}`).join("\n");
	for (const lang of ["rex", "rexd"]) expect(await scopes(lang, "for")).toContain("for:meta.embedded.block.rex keyword.control.rex");
	for (const lang of ["rext", "rexc", "rx"]) expect(await scopes(lang, "[2+]")).toContain("[:meta.embedded.block.rext");
	expect(await scopes("ruby", "for")).not.toContain("meta.embedded");
	expect((await scopes("rex", "for")).endsWith("for:")).toBe(true); // the block ends
});
