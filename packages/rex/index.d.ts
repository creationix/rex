export interface Diagnostic {
	message: string;
	/** Where it starts and ends, as indexes in the source string. */
	start: number;
	end: number;
	severity: "error" | "warning";
}

export interface DomainOptions {
	/** The text of a `.rexd` domain file: what the host gives the program. */
	domain?: string;
}

export interface RunOptions extends DomainOptions {
	/** The most gas the program may use. 0, the default, is no limit. */
	gas?: number;
}

export interface RunResult {
	/** The compiled program, or an empty string if it didn't parse. */
	bytecode: string;
	/** The result, written as `rex run` prints it. Not there if the program failed. */
	value?: string;
	/** The gas used. Not there if the program failed. */
	gas?: number;
	/** Why the program didn't parse, or failed. */
	error?: string;
}

/** Compiles Rex to REXC bytecode. Throws a SyntaxError, `line:column: message`, if it doesn't parse. */
export function compile(source: string, options?: DomainOptions): string;

/** Parse errors, and with a domain, the type checker's errors and warnings. */
export function check(source: string, options?: DomainOptions): Diagnostic[];

/** Parses Rex. `ast` is the compiler's own debugging text for the lowered program, and may change in any release. */
export function parse(source: string): { ast: string; errors: Diagnostic[] };

/** Compiles and runs a program. */
export function run(source: string, options?: RunOptions): RunResult;
