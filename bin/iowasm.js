#!/usr/bin/env node
"use strict";

import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const replModuleUrl = pathToFileURL(resolve(__dirname, "../repl/node-repl.mjs"));

await import(replModuleUrl.href);
