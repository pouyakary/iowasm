"use strict";

import path from "node:path";
import { readFile } from "node:fs/promises";
import { IoRuntime } from "./io-runtime.mjs";

async function runIoFile(filePath, { args = [] } = {}) {
  const runtime = IoRuntime.clone();
  runtime.setProgramName("iowasm");
  runtime.setProgramArguments(args);

  let exitCode = 0;

  try {
    const absolutePath = path.resolve(process.cwd(), filePath);
    await runtime.initialize();
    const source = await readFile(absolutePath, "utf8");
    const { hadError } = runtime.evaluate(source, {
      label: absolutePath,
      printResult: false,
    });
    exitCode = hadError ? 1 : 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    exitCode = 1;
  } finally {
    runtime.cleanup();
  }

  return { exitCode };
}

export { runIoFile };
