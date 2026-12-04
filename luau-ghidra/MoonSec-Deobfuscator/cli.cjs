#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { deobfuscateToSource } = require("./src/decompiler.js");
const input = process.argv[2], output = process.argv[3];
if (!input || !output) {
  console.error("Usage: node cli.cjs <input.lua> <output.lua>");
  process.exit(2);
}
try {
  const source = fs.readFileSync(input, "utf8");
  const result = deobfuscateToSource(source);
  if (typeof result !== "string" || !result.trim()) throw new Error("MoonSec engine returned empty output.");
  fs.writeFileSync(output, result, "utf8");
  console.log("MoonSec decompilation output written.");
} catch (error) {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
}
