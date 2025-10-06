# Io WASM Repl

This is [Io Language](https://iolanguage.org)'s [REPL](https://github.com/stevedekorte/ioWasm) running inside of the Node. Why? Because the Io Language is now old and deprecated and does not run on modern hardware. However, this implementation runs the originally compiled Io Language inside of the WASM runtime which is both performant and works on all platforms. This is done by extracting the WASM binary of Io from its REPL page.

- To run it, install iowasm by `% npm install -g iowasm` and then do `% iowasm` to start the REPL.

- Also you may run a file by running `% iowasm file.io`
