// Tokenizes the two encodings of Rex data, for highlighting.
//
//   REXC, as the Rex compiler writes it: each value is its varint (or name), then its tag, then
//   its body, read left to right.
//   RX, as @creationix/rx writes it: the same three parts the other way round, read right to left.

export type TokenType = "keyword" | "operator" | "string" | "number" | "variable" | "property" | "type" | "regexp";
/** A token's place in the text, in UTF-16 code units. */
export type Token = { start: number; end: number; type: TokenType };

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";
const DIGIT = new Int8Array(256).fill(-1);
for (let i = 0; i < 64; i++) DIGIT[DIGITS.charCodeAt(i)] = i;

const LEAVES: Record<string, TokenType> = {
	"+": "number", "*": "number", "^": "regexp", "'": "variable", "$": "variable", "%": "keyword", "\\": "keyword",
};
/** How many values follow each of REXC's fixed-arity tags, and are part of its own. */
const ARITY: Record<string, number> = { "*": 1, "=": 2, "/": 2, "~": 1, ";": 1 };
const CLOSER: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** Sizes and pointers count UTF-8 bytes, so the readers work on those, and map tokens back at the end. */
class Reader {
	bytes: Uint8Array;
	tokens: Token[] = [];

	constructor(private text: string) {
		this.bytes = new TextEncoder().encode(text);
	}

	char(i: number): string {
		return i >= 0 && i < this.bytes.length ? String.fromCharCode(this.bytes[i]!) : "";
	}
	digit(i: number): boolean {
		return i >= 0 && i < this.bytes.length && DIGIT[this.bytes[i]!]! >= 0;
	}
	space(i: number): boolean {
		return i >= 0 && i < this.bytes.length && " \t\r\n".includes(this.char(i));
	}
	number(from: number, to: number): number {
		let n = 0;
		for (let i = from; i < to; i++) n = n * 64 + DIGIT[this.bytes[i]!]!;
		return n;
	}
	push(start: number, end: number, type: TokenType) {
		if (end > start) this.tokens.push({ start, end, type });
	}

	/** The tokens in the order of the text, at its UTF-16 offsets. */
	finish(): Token[] {
		this.tokens.sort((a, b) => a.start - b.start);
		if (this.bytes.length === this.text.length) return this.tokens; // all ASCII
		const units = new Uint32Array(this.bytes.length + 1);
		let at = 0;
		let unit = 0;
		for (const ch of this.text) {
			const cp = ch.codePointAt(0)!;
			const size = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
			units.fill(unit, at, at + size);
			at += size;
			unit += ch.length;
		}
		units[at] = unit;
		return this.tokens.map((t) => ({ start: units[t.start]!, end: units[t.end]!, type: t.type }));
	}
}

// ── REXC, left to right ─────────────────────────────────────────────

class Rexc extends Reader {
	all() {
		let at = 0;
		while (at < this.bytes.length) at = Math.max(at + 1, this.value(at, false));
	}

	skip(at: number): number {
		while (this.space(at)) at++;
		return at;
	}

	/** Reads the value at `at`, and returns where it ends. */
	value(at: number, isKey: boolean): number {
		const start = this.skip(at);
		let i = start;
		while (this.digit(i)) i++;
		const tag = this.char(i);
		const end = i + 1;
		if (tag in CLOSER) return this.container(i, false);
		if (tag === ")" || tag === "]" || tag === "}" || tag === "") return i; // not a value: the caller's
		if (tag === ",") {
			const body = Math.min(end + this.number(start, i), this.bytes.length);
			this.push(start, body, isKey ? "property" : "string");
			return body;
		}
		if (tag === ".") {
			this.push(start, end, isKey ? "property" : "operator");
			const stop = Math.min(end + this.number(start, i), this.bytes.length);
			let seg = end;
			while (seg < stop) seg = Math.max(seg + 1, this.value(seg, isKey));
			return seg;
		}
		if ("?&|><#".includes(tag)) { // before a container
			this.push(start, end, "keyword");
			const open = this.skip(end);
			let paren = open;
			while (this.digit(paren)) paren++;
			return this.char(paren) in CLOSER ? this.container(paren, true) : end;
		}
		if (tag in LEAVES) this.push(start, end, isKey ? "property" : LEAVES[tag]!);
		else if (tag in ARITY) this.push(i, end, tag === ";" ? "keyword" : "operator");
		let next = end;
		for (let n = ARITY[tag] ?? 0; n > 0; n--) next = this.value(next, isKey && tag === "*");
		return next;
	}

	/** Reads the container opened at `open`. A comprehension's braces hold expressions, not pairs. */
	container(open: number, modified: boolean): number {
		const closer = CLOSER[this.char(open)]!;
		let at = this.skip(open + 1);
		// An index has a header, where a while loop's # has none
		let i = at;
		while (this.digit(i)) i++;
		if (i > at && this.char(i) === "#") {
			const packed = this.number(at, i);
			const table = Math.min(i + 1 + (packed >> 3) * ((packed & 7) + 1), this.bytes.length);
			this.push(at, i + 1, "keyword");
			this.push(i + 1, table, "type");
			at = table;
		}
		let keyed = closer === "}" && !modified;
		if (keyed && this.sharesSchema(at)) {
			at = this.value(at, false);
			keyed = false;
		}
		for (let n = 0; ; n++) {
			at = this.skip(at);
			const ch = this.char(at);
			if (ch === "" || ch === closer) return Math.min(at + 1, this.bytes.length);
			at = Math.max(at + 1, this.value(at, keyed && n % 2 === 0));
		}
	}

	/** Whether an object starts with a pointer to another, whose keys it has, not to a key. */
	sharesSchema(at: number): boolean {
		for (let hops = 0; hops < 16; hops++) {
			let i = at;
			while (this.digit(i)) i++;
			const tag = this.char(i);
			if (tag !== "^") return hops > 0 && (tag === "{" || tag === "[");
			at = i + 1 + this.number(at, i);
		}
		return false;
	}
}

// ── RX, right to left ───────────────────────────────────────────────

class NotRx extends Error {}

class Rx extends Reader {
	/** Reads the whole text as one value. Throws NotRx when it isn't one. */
	all() {
		let end = this.bytes.length;
		while (this.space(end - 1)) end--;
		let start = 0;
		while (this.space(start)) start++;
		if (end === start || this.value(end, false) !== start) throw new NotRx();
	}

	/** The tag of the value that ends at `end`, and where it is. */
	tag(end: number): { at: number; tag: string } {
		let at = end - 1;
		while (this.digit(at)) at--;
		return { at, tag: this.char(at) };
	}

	/** Reads the value that ends at `end`, and returns where it starts. */
	value(end: number, isKey: boolean): number {
		const { at, tag } = this.tag(end);
		if (tag === "'" || tag === "+" || tag === "^") {
			this.push(at, end, isKey ? "property" : LEAVES[tag]!);
			return at;
		}
		if (tag === "*") {
			this.push(at, end, isKey ? "property" : "number");
			return this.value(at, isKey);
		}
		if (!tag || !",.:;".includes(tag)) throw new NotRx();
		const start = at - this.number(at + 1, end);
		if (start < 0) throw new NotRx();
		if (tag === ",") {
			this.push(start, end, isKey ? "property" : "string");
			return start;
		}
		this.push(at, end, isKey ? "property" : tag === "." ? "operator" : "keyword");
		let next = at;
		let keyed = tag === ":";
		if (keyed && next > start && this.sharesSchema(next)) {
			next = this.value(next, false);
			keyed = false;
		}
		if (tag !== "." && next > start) next = this.index(next);
		for (let n = 0; next > start; n++) next = this.value(next, tag === "." ? isKey : keyed && n % 2 === 0);
		if (next !== start) throw new NotRx();
		return start;
	}

	index(end: number): number {
		const { at, tag } = this.tag(end);
		if (tag !== "#") return end;
		const packed = this.number(at + 1, end);
		const table = at - (packed >> 3) * ((packed & 7) + 1);
		if (table < 0) throw new NotRx();
		this.push(at, end, "keyword");
		this.push(table, at, "type");
		return table;
	}

	/** Whether an object starts with a reference to a schema, or a pointer to a container. */
	sharesSchema(end: number): boolean {
		const { at, tag } = this.tag(end);
		if (tag === "'") return true;
		if (tag !== "^") return false;
		const target = this.tag(at - this.number(at + 1, end)).tag;
		return target === ":" || target === ";";
	}
}

/** Tokenizes REXC: a program, a value, or a documentation snippet of several. */
export function tokenizeRexc(text: string): Token[] {
	const reader = new Rexc(text);
	try {
		reader.all();
	} catch (error) {
		if (!(error instanceof RangeError)) throw error; // nested too deep: keep what was read
	}
	return reader.finish();
}

/** Tokenizes a `.rx` file, which `@creationix/rx` or `rex encode` may have written. */
export function tokenizeRx(text: string): Token[] {
	const reader = new Rx(text);
	try {
		reader.all();
		return reader.finish();
	} catch (error) {
		if (!(error instanceof NotRx) && !(error instanceof RangeError)) throw error;
		return tokenizeRexc(text);
	}
}
