#!/usr/bin/env node
"use strict";

import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const args = process.argv.slice(2);

if (args.length === 0) {
  const replModuleUrl = pathToFileURL(resolve(__dirname, "../repl/node-repl.mjs"));
  await import(replModuleUrl.href);
} else {
  const [filePath, ...rest] = args;
  const runModuleUrl = pathToFileURL(resolve(__dirname, "../repl/run-io-file.mjs"));
  const { runIoFile } = await import(runModuleUrl.href);
  const { exitCode } = await runIoFile(filePath, {
    args: [filePath, ...rest],
  });
  process.exit(exitCode);
}
