#!/usr/bin/env node
"use strict";

import { createInterface } from "node:readline";
import { IoRuntime } from "./io-runtime.mjs";

await import("./ReplHistory.js");

class NodeRepl extends IoRuntime {
  initPrototype() {
    super.initPrototype();
    this.newSlot("history", null);
    this.newSlot("rl", null);
    this.newSlot("prompt", "io> ");
  }

  init() {
    super.init();
    this.setHistory(ReplHistory.clone());
  }

  async start() {
    await this.initialize();
    this.setupReadline();
    console.log(
      "Io Language - Copyright (c) 2002, 2003 Steve Dekorte. All rights reserved."
    );
    console.log(
      "Repl - Copyright (c) 2025-present Pouya Kary. All rights reserved.\n"
    );
    this.rl().prompt();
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

  eval(ioCode) {
    return this.evaluate(ioCode, { label: "repl", printResult: true });
  }
}

NodeRepl.initThisClass();

await NodeRepl.clone().start();
