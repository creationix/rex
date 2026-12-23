import { expect, test } from "bun:test";
import { check, compile, parse, run } from "@creationix/rex";

test("run", () => {
	const result = run("x = 1 + 2 x * 10");
	expect(result.value).toBe("30");
	expect(result.error).toBeUndefined();
	expect(typeof result.gas).toBe("number");
	expect(result.bytecode).toBe(compile("x = 1 + 2 x * 10"));
	expect(run("1 +").error).toMatch(/^1:/);
	expect(run("while true do 1 end", { gas: 1000 }).error).toContain("gas");
});

test("compile throws a SyntaxError", () => {
	expect(() => compile("1 +")).toThrow(SyntaxError);
	expect(compile('"hello"').trim()).toBe("5,hello");
});

test("check, with positions in the string", () => {
	const domain = "extern name: str";
	expect(check("name", { domain })).toEqual([]);
	const source = '["é😀", nme]';
	const [error] = check(source, { domain });
	expect(error!.severity).toBe("error");
	expect(source.slice(error!.start, error!.end)).toBe("nme");
});

test("parse", () => {
	expect(parse("1 + 2").errors).toEqual([]);
	expect(parse("1 +").errors.length).toBeGreaterThan(0);
});
