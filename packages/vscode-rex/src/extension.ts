import { execFileSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as vscode from "vscode";
import { LanguageClient, type LanguageClientOptions, type ServerOptions } from "vscode-languageclient/node";
import { type Token, type TokenType, tokenizeRexc, tokenizeRx } from "./bytecode";

const INSTALL_URL = "https://github.com/creationix/rex/tree/main/packages/vscode-rex#the-rex-command";

let client: LanguageClient | undefined;
let warned = false;

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.commands.registerCommand("rex.runFile", runFile),
		vscode.commands.registerCommand("rex.restartServer", restartServer),
		vscode.workspace.onDidOpenTextDocument(startServerFor),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration("rex")) return restartServer();
		}),
	);
	for (const [language, tokenize] of [["rext", tokenizeRexc], ["rx", tokenizeRx]] as const) {
		context.subscriptions.push(
			vscode.languages.registerDocumentSemanticTokensProvider({ language }, {
				provideDocumentSemanticTokens(doc) {
					const builder = new vscode.SemanticTokensBuilder(legend);
					pushTokens(builder, doc, 0, doc.getText(), tokenize);
					return builder.build();
				},
			}, legend),
		);
	}
	context.subscriptions.push(
		vscode.languages.registerDocumentSemanticTokensProvider({ language: "markdown" }, markdownTokens, legend),
	);
	for (const doc of vscode.workspace.textDocuments) startServerFor(doc);
}

export async function deactivate(): Promise<void> {
	await stopServer();
}

// ── Commands ─────────────────────────────────────────────────────────

async function runFile() {
	const doc = vscode.window.activeTextEditor?.document;
	if (!doc || doc.uri.scheme !== "file" || !doc.fileName.endsWith(".rex")) {
		vscode.window.showWarningMessage("Rex: open a local .rex file to run.");
		return;
	}
	if (doc.isDirty && !(await doc.save())) {
		vscode.window.showWarningMessage("Rex: save failed; run cancelled.");
		return;
	}
	const rexPath = findRexBinary();
	if (!rexPath) return warnNoRex();
	const terminal = vscode.window.createTerminal({ name: "Rex Run" });
	terminal.show(true);
	// PowerShell runs a quoted path only after &
	const call = process.platform === "win32" ? "& " : "";
	terminal.sendText(`${call}${shellQuote(rexPath)} run ${shellQuote(doc.uri.fsPath)}`);
}

// ── Language server ──────────────────────────────────────────────────

/** Starts the server with the first Rex document, so other files never ask for the rex command. */
function startServerFor(doc: vscode.TextDocument) {
	if (client || doc.languageId !== "rex") return;
	const command = findRexBinary();
	if (!command) {
		if (!warned) warnNoRex();
		warned = true;
		return;
	}
	const serverOptions: ServerOptions = { command, args: ["lsp"] };
	const clientOptions: LanguageClientOptions = {
		documentSelector: [
			{ scheme: "file", language: "rex" },
			{ scheme: "untitled", language: "rex" },
		],
		initializationOptions: { domain: domainFile() },
	};
	client = new LanguageClient("rex", "Rex Language Server", serverOptions, clientOptions);
	client.start().catch((error) => {
		vscode.window.showErrorMessage(`Rex: ${command} lsp didn't start: ${error?.message ?? error}`);
	});
}

async function stopServer() {
	const old = client;
	client = undefined;
	// A server that never started can't be stopped, and needn't be
	await old?.stop().catch(() => {});
}

async function restartServer() {
	await stopServer();
	warned = false;
	for (const doc of vscode.workspace.textDocuments) startServerFor(doc);
}

/** The rex.domainFile setting, from the workspace's folder when it's relative. */
function domainFile(): string | undefined {
	const file = vscode.workspace.getConfiguration("rex").get<string>("domainFile");
	if (!file) return undefined;
	const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	return folder ? resolve(folder, file) : file;
}

async function warnNoRex() {
	const choice = await vscode.window.showWarningMessage(
		"Rex: the rex command wasn't found, so there are no diagnostics, hovers or formatting. Install it, or set rex.path.",
		"How to install",
		"Open settings",
	);
	if (choice === "How to install") vscode.env.openExternal(vscode.Uri.parse(INSTALL_URL));
	if (choice === "Open settings") vscode.commands.executeCommand("workbench.action.openSettings", "rex.path");
}

// ── Bytecode highlighting ────────────────────────────────────────────

const TYPES: TokenType[] = ["keyword", "operator", "string", "number", "variable", "property", "type", "regexp"];
const legend = new vscode.SemanticTokensLegend(TYPES, []);

/** Adds the tokens of `text`, which starts at offset `base` of the document, split at line ends. */
function pushTokens(
	builder: vscode.SemanticTokensBuilder, doc: vscode.TextDocument, base: number, text: string,
	tokenize: (text: string) => Token[],
) {
	for (const { start, end, type } of tokenize(text)) {
		const to = doc.positionAt(base + end);
		for (let from = doc.positionAt(base + start); from.isBefore(to); from = new vscode.Position(from.line + 1, 0)) {
			const stop = from.line === to.line ? to.character : doc.lineAt(from.line).text.length;
			if (stop > from.character) builder.push(from.line, from.character, stop - from.character, TYPES.indexOf(type));
		}
	}
}

const FENCE = /^([ \t]*)(`{3,}|~{3,})[ \t]*(rext|rexc|rx)[ \t]*\r?\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm;

const markdownTokens: vscode.DocumentSemanticTokensProvider = {
	provideDocumentSemanticTokens(doc) {
		const builder = new vscode.SemanticTokensBuilder(legend);
		for (const match of doc.getText().matchAll(FENCE)) {
			const body = match[4]!;
			const base = match.index + match[0].indexOf("\n") + 1;
			pushTokens(builder, doc, base, body, match[3] === "rx" ? tokenizeRx : tokenizeRexc);
		}
		return builder.build();
	},
};

// ── Finding rex ──────────────────────────────────────────────────────

function shellQuote(s: string): string {
	return process.platform === "win32" ? `'${s.replace(/'/g, "''")}'` : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** When an executable file was last built, or 0 when it isn't one. */
function builtAt(path: string): number {
	try {
		accessSync(path, constants.X_OK);
		const stat = statSync(path);
		return stat.isFile() ? stat.mtimeMs : 0;
	} catch {
		return 0;
	}
}

function findRexBinary(): string | undefined {
	const exe = process.platform === "win32" ? "rex.exe" : "rex";

	const configured = vscode.workspace.getConfiguration("rex").get<string>("path");
	if (configured && builtAt(configured)) return configured;

	// In a checkout of Rex itself, its newest build
	for (const folder of vscode.workspace.workspaceFolders ?? []) {
		for (let dir = folder.uri.fsPath; ; dir = dirname(dir)) {
			const builds = ["release", "debug"].map((profile) => join(dir, "target", profile, exe));
			const [newest] = builds.filter(builtAt).sort((a, b) => builtAt(b) - builtAt(a));
			if (newest) return newest;
			if (dirname(dir) === dir) break;
		}
	}

	const cargo = join(homedir(), ".cargo", "bin", exe);
	if (builtAt(cargo)) return cargo;

	// VS Code may not have the shell's PATH, so ask a login shell
	try {
		const found = process.platform === "win32"
			? execFileSync("where", ["rex"], { encoding: "utf8" })
			: execFileSync(process.env.SHELL || "/bin/sh", ["-lc", "command -v rex"], { encoding: "utf8" });
		const path = found.trim().split(/\r?\n/).pop()!;
		if (builtAt(path)) return path;
	} catch {}
	return undefined;
}
