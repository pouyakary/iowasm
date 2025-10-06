#!/usr/bin/env node
"use strict";

import path from "node:path";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const moduleUrl = new URL("./iovm.js", import.meta.url);

// Provide minimal browser-like globals expected by the wasm bundle.
if (typeof globalThis.window === "undefined") {
  globalThis.window = globalThis;
}

if (typeof globalThis.self === "undefined") {
  globalThis.self = globalThis;
}

if (typeof globalThis.document === "undefined") {
  globalThis.document = {};
}

if (typeof globalThis.navigator === "undefined") {
  globalThis.navigator = { userAgent: "node" };
}

if (typeof globalThis.location === "undefined") {
  globalThis.location = { href: moduleUrl.href };
}

// Ensure shared base classes are available on the global object
await import("./shared/Base/getGlobalThis.js");
await import("./shared/Base/Base.js");
await import("./shared/Base/Type.js");
await import("./ReplHistory.js");
await import("./WasmLoader.js");

const globalThisRef = getGlobalThis();

// Provide browser-only helper used by the Io-to-JS bridge
if (!globalThisRef.onIoToJsMessage) {
  globalThisRef.onIoToJsMessage = function (jsonString) {
    try {
      const payload = JSON.parse(jsonString);
      console.log("JS: onIoToJsMessage:", payload);
    } catch (error) {
      console.log("JS: onIoToJsMessage (raw):", jsonString);
    }
  };
}

// Polyfill fetch for local file URLs so the Emscripten module can load the wasm binary.
const originalFetch = typeof fetch === "function" ? fetch : null;

globalThisRef.fetch = async function (resource, init) {
  const resolveResourceUrl = (input) => {
    if (input instanceof URL) {
      return input;
    }

    if (typeof input === "string") {
      try {
        return new URL(input, moduleUrl);
      } catch (_) {
        // Fallback to file URL relative to current working directory
        return new URL(pathToFileURL(path.resolve(process.cwd(), input)).href);
      }
    }

    if (input && typeof input === "object" && typeof input.url === "string") {
      return new URL(input.url);
    }

    throw new TypeError("Unsupported fetch resource type");
  };

  const targetUrl = resolveResourceUrl(resource);

  if (targetUrl.protocol === "file:") {
    const filePath = fileURLToPath(targetUrl);
    const data = await readFile(filePath);
    const responseInit = {
      status: 200,
      headers: { "content-type": "application/wasm" },
    };
    return new Response(data, responseInit);
  }

  if (!originalFetch) {
    throw new TypeError("Fetch is not available in this environment");
  }

  return originalFetch(resource, init);
};

class NodeRepl extends Base {
  initPrototype() {
    this.newSlot("loader", null);
    this.newSlot("wasmModule", null);
    this.newSlot("ioState", null);
    this.newSlot("history", null);
    this.newSlot("isEvaling", false);
    this.newSlot("currentOutput", null);
    this.newSlot("currentError", null);
    this.newSlot("rl", null);
    this.newSlot("prompt", "io> ");
  }

  init() {
    super.init();
    this.setHistory(ReplHistory.clone());
    this.setCurrentOutput([]);
    this.setCurrentError([]);
  }

  async start() {
    await this.loadWasmModule();
    this.setupReadline();
    console.log(
      "Io Language - Copyright (c) 2002, 2003 Steve Dekorte. All rights reserved."
    );
    console.log(
      "Repl - Copyright (c) 2025-present Pouya Kary. All rights reserved.\n"
    );
    this.rl().prompt();
  }

  async loadWasmModule() {
    const loader = WasmLoader.shared();
    loader.setPath(moduleUrl.href);
    loader.setDelegate(this);

    const module = loader.module();
    module.locateFile = (filename) => {
      return new URL(filename, moduleUrl).href;
    };

    this.setLoader(loader);

    return new Promise((resolve, reject) => {
      this._loadResolve = resolve;
      this._loadReject = reject;
      try {
        loader.load();
      } catch (error) {
        reject(error);
      }
    });
  }

  onWasmLoaded() {
    this.setWasmModule(this.loader().module());
    this.resetIoState();
    if (this._loadResolve) {
      this._loadResolve();
    }
  }

  onStandardOutput(text) {
    const message = Array.isArray(text) ? text.join(" ") : String(text);
    if (this.isEvaling() && this.currentOutput()) {
      this.currentOutput().push(message);
    } else {
      console.log(message);
    }
  }

  onStandardError(text) {
    const message = Array.isArray(text) ? text.join(" ") : String(text);
    if (this.isEvaling() && this.currentError()) {
      this.currentError().push(message);
    } else {
      console.error(message);
    }
  }

  setupReadline() {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: this.prompt(),
      historySize: this.history().maxEntries(),
    });

    rl.on("line", async (line) => {
      const trimmed = line.trim();
      if (trimmed === ":quit" || trimmed === ":exit") {
        rl.close();
        return;
      }

      this.history().updateCurrentEntry(line);
      this.history().addEntry("");

      if (trimmed.length === 0) {
        rl.prompt();
        return;
      }

      try {
        this.eval(line);
      } catch (error) {
        console.error("Evaluation error:", error);
      }

      rl.prompt();
    });

    rl.on("SIGINT", () => {
      console.log("^C");
      rl.prompt();
    });

    rl.on("close", () => {
      this.cleanup();
      process.stdout.write("\nBye!\n");
      process.exit(0);
    });

    this.setRl(rl);
  }

  wasm() {
    return this.wasmModule();
  }

  resetIoState() {
    this.setIoState(this.newIoState());
  }

  newIoState() {
    this.cleanup();
    const wasmInstance = this.wasm();
    const state = wasmInstance._IoState_new();
    wasmInstance._IoState_init(state);
    return state;
  }

  cleanup() {
    const wasmInstance = this.wasm();
    const ioState = this.ioState();
    if (wasmInstance && ioState) {
      wasmInstance._IoState_free(ioState);
      this.setIoState(null);
    }
  }

  eval(ioCode) {
    this.setCurrentOutput([]);
    this.setCurrentError([]);
    this.setIsEvaling(true);

    try {
      const wasmInstance = this.wasm();
      const ioState = this.ioState();
      const lobby = wasmInstance._IoState_lobby(ioState);
      const codePointer = wasmInstance.allocateUTF8(ioCode);
      const labelPointer = wasmInstance.allocateUTF8("repl");

      wasmInstance._IoState_on_doCString_withLabel_andPrintResult(
        ioState,
        lobby,
        codePointer,
        labelPointer
      );

      wasmInstance._free(codePointer);
      wasmInstance._free(labelPointer);
    } catch (error) {
      this.currentError().push(String(error));
    } finally {
      this.setIsEvaling(false);
      this.flushBuffers();
    }
  }

  flushBuffers() {
    const outputs = this.currentOutput();
    const errors = this.currentError();

    if (outputs && outputs.length) {
      process.stdout.write(outputs.join("\n") + "\n");
    }

    if (errors && errors.length) {
      process.stderr.write(errors.join("\n") + "\n");
    }

    this.setCurrentOutput([]);
    this.setCurrentError([]);
  }
}

NodeRepl.initThisClass();

await NodeRepl.clone().start();
