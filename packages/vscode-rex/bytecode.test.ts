import { expect, test } from "bun:test";
// @ts-expect-error the library's own build, with no types beside it
import { stringify } from "../../vendor/rx-0.10.0.js";
import { type Token, tokenizeRexc, tokenizeRx } from "./src/bytecode";

const of = (text: string, tokens: Token[], type: string) =>
	tokens.filter((t) => t.type === type).map((t) => text.slice(t.start, t.end));
const rexcKeys = (text: string) => of(text, tokenizeRexc(text), "property");
const rxKeys = (text: string) => of(text, tokenizeRx(text), "property");

/** Tokens in order, none overlapping, none empty. */
function sound(tokens: Token[], text: string) {
	let at = 0;
	for (const t of tokens) {
		expect(t.start).toBeGreaterThanOrEqual(at);
		expect(t.end).toBeGreaterThan(t.start);
		at = t.end;
	}
	expect(at).toBeLessThanOrEqual(text.length);
}

test("REXC: keys and values", () => {
	// rex encode of {"name":"Tim","tags":["a","b"],"n":1.5}, with a key after the decimal
	expect(rexcKeys("{4,name3,Tim4,tags[1,a1,b]1,n1*u+2,ok't}")).toEqual(["4,name", "4,tags", "1,n", "2,ok"]);
	expect(rexcKeys("{1,a=x$2+1,b(ad%x$2+)1,c?(x$ 2[2+] 2+)1,d~x$}")).toEqual(["1,a", "1,b", "1,c", "1,d"]);
});

test("REXC: sizes count bytes, tokens count UTF-16 units", () => {
	const text = "{2,é4,😀1,b1,c}";
	expect(rexcKeys(text)).toEqual(["2,é", "1,b"]);
	expect(of(text, tokenizeRexc(text), "string")).toEqual(["4,😀", "1,c"]);
	expect(of("[5,a\nb\nc2+]", tokenizeRexc("[5,a\nb\nc2+]"), "string")).toEqual(["5,a\nb\nc"]);
});

test("REXC: a shared schema has no keys of its own, a repeated key does", () => {
	expect(rexcKeys("[{9^3,Bob1k+}{4,name3,Ada3,age3O+}]")).toEqual(["4,name", "3,age"]);
	expect(rexcKeys("[{4^2+1,b4+}4,name]")).toEqual(["4^", "1,b"]);
});

test("REXC: an index is not a while loop", () => {
	const index = "[o#0242+4+6+]";
	expect(of(index, tokenizeRexc(index), "type")).toEqual(["024"]);
	const loop = "#[(le%a$max$)a$]";
	expect(of(loop, tokenizeRexc(loop), "keyword")).toEqual(["#", "le%"]);
	expect(of(loop, tokenizeRexc(loop), "variable")).toEqual(["a$", "max$", "a$"]);
});

test("REXC: broken text ends, and stays sound", () => {
	for (const text of ["{", "9,ab", "[[[", ")))", "=", "zzzz#[", "zzzzzzz.", "{zz^", "3*", "\u{1f600}", "([)]"]) {
		sound(tokenizeRexc(text), text);
		sound(tokenizeRx(text), text);
	}
});

test("RX: reads the library's output from the right", () => {
	expect(rxKeys(stringify({ name: "Tim", tags: ["a", "b"], n: 1.5, ok: true }))).toEqual(["ok,2", "n,1", "tags,4", "name,4"]);
	expect(rxKeys(`${stringify({ "é": "😀", b: 1 })}\n`)).toEqual(["b,1", "é,2"]);
});

test("RX: every key and string of larger documents", () => {
	const rows = Array.from({ length: 40 }, (_, i) => ({ id: i, path: `/docs/guide/page-${i}`, score: i / 8, on: i % 2 === 0 }));
	const map = Object.fromEntries(rows.map((r) => [`key-${r.id}`, { [`own${r.id}`]: r.score }]));
	for (const value of [rows, map, { rows, map }]) {
		const text: string = stringify(value);
		const tokens = tokenizeRx(text);
		sound(tokens, text);
		// Between them the tokens cover all of it: nothing was skipped or misread
		expect(tokens.reduce((n, t) => n + t.end - t.start, 0)).toBe(text.length);
	}
	const keys = rxKeys(stringify(map));
	expect(keys.filter((k) => k.startsWith("own")).length).toBe(40);
});

test("a .rx file written by rex encode reads from the left", () => {
	expect(rxKeys("{4,name3,Tim1,n1*u+}\n")).toEqual(["4,name", "1,n"]);
});
