"use strict";

import path from "node:path";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const runtimeModuleUrl = new URL("./iovm.js", import.meta.url);

let environmentPromise = null;

async function ensureEnvironment() {
  if (environmentPromise) {
    return environmentPromise;
  }

  environmentPromise = (async () => {
    const globalRoot = globalThis;

    if (typeof globalRoot.window === "undefined") {
      globalRoot.window = globalRoot;
    }

    if (typeof globalRoot.self === "undefined") {
      globalRoot.self = globalRoot;
    }

    if (typeof globalRoot.document === "undefined") {
      globalRoot.document = {};
    }

    if (typeof globalRoot.navigator === "undefined") {
      globalRoot.navigator = { userAgent: "node" };
    }

    if (typeof globalRoot.location === "undefined") {
      globalRoot.location = { href: runtimeModuleUrl.href };
    }

    await import("./shared/Base/getGlobalThis.js");

    const globalThisRef = getGlobalThis();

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

    if (!globalThisRef.__ioWasmFetchPatched) {
      const originalFetch = typeof globalThisRef.fetch === "function" ? globalThisRef.fetch : null;

      const fetchForIo = async function (resource, init) {
        const resolveResourceUrl = (input) => {
          if (input instanceof URL) {
            return input;
          }

          if (typeof input === "string") {
            try {
              return new URL(input, runtimeModuleUrl);
            } catch (error) {
              const absolute = path.resolve(process.cwd(), input);
              return pathToFileURL(absolute);
            }
          }

          if (input && typeof input === "object" && typeof input.url === "string") {
            return new URL(input.url);
          }

          throw new TypeError("Unsupported fetch resource type");
        };

        const targetUrl = resolveResourceUrl(resource);

        if (targetUrl.protocol === "file:") {
          const filePath = targetUrl.pathname
            ? decodeURIComponent(targetUrl.pathname)
            : targetUrl.href;
          const data = await readFile(filePath);
          return new Response(data, {
            status: 200,
            headers: { "content-type": "application/wasm" },
          });
        }

        if (!originalFetch) {
          throw new TypeError("Fetch is not available in this environment");
        }

        return originalFetch(resource, init);
      };

      Object.defineProperty(fetchForIo, "__originalFetch", {
        value: originalFetch,
        enumerable: false,
        configurable: false,
        writable: false,
      });

      globalThisRef.fetch = fetchForIo;
      Object.defineProperty(globalThisRef, "__ioWasmFetchPatched", {
        value: true,
        enumerable: false,
        configurable: false,
        writable: false,
      });
    }

    await import("./shared/Base/Base.js");
    await import("./shared/Base/Type.js");
    await import("./WasmLoader.js");
  })();

  return environmentPromise;
}

await ensureEnvironment();

class IoRuntime extends Base {
  initPrototype() {
    super.initPrototype();
    this.newSlot("loader", null);
    this.newSlot("wasmModule", null);
    this.newSlot("ioState", null);
    this.newSlot("isEvaling", false);
    this.newSlot("currentOutput", null);
    this.newSlot("currentError", null);
    this.newSlot("programArguments", []);
    this.newSlot("programName", "iowasm");
  }

  init() {
    super.init();
    this.setCurrentOutput([]);
    this.setCurrentError([]);
  }

  wasm() {
    return this.wasmModule();
  }

  async initialize() {
    if (!this._initializePromise) {
      this._initializePromise = this.loadWasmModule();
    }
    return this._initializePromise;
  }

  async loadWasmModule() {
    const loader = WasmLoader.shared();
    loader.setPath(runtimeModuleUrl.href);
    loader.setDelegate(this);

    const module = loader.module();
    module.locateFile = (filename) => new URL(filename, runtimeModuleUrl).href;

    if (Array.isArray(this.programArguments())) {
      module.arguments = [...this.programArguments()];
    }

    if (typeof this.programName() === "string") {
      module.thisProgram = this.programName();
    }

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

  evaluate(ioCode, options = {}) {
    const { label = "repl", printResult = false } = options;

    this.setCurrentOutput([]);
    this.setCurrentError([]);
    this.setIsEvaling(true);

    let hadError = false;

    try {
      const wasmInstance = this.wasm();
      const ioState = this.ioState();
      const lobby = wasmInstance._IoState_lobby(ioState);
      const codePointer = wasmInstance.allocateUTF8(ioCode);
      const labelPointer = wasmInstance.allocateUTF8(label);

      const method = printResult
        ? wasmInstance._IoState_on_doCString_withLabel_andPrintResult
        : wasmInstance._IoState_on_doCString_withLabel_;

      if (typeof method !== "function") {
        throw new TypeError("IoState evaluation method is unavailable");
      }

      method.call(wasmInstance, ioState, lobby, codePointer, labelPointer);

      wasmInstance._free(codePointer);
      wasmInstance._free(labelPointer);
    } catch (error) {
      this.currentError().push(String(error));
    } finally {
      this.setIsEvaling(false);
      hadError = Boolean(this.currentError() && this.currentError().length);
      this.flushBuffers();
    }

    return { hadError };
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

IoRuntime.initThisClass();

export { IoRuntime, ensureEnvironment };
