// The package under Node, as the tests run it under Bun.
import assert from "node:assert";
import { check, run } from "@creationix/rex";

assert.equal(run("1 + 2").value, "3");
assert.equal(check("nme", { domain: "extern name: str" })[0].message, "undefined variable 'nme'");
console.log("ok under Node", process.version);
