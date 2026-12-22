import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StringDecoder } from "node:string_decoder";
import { extensible } from "./extensions.js";

const hostPath = fileURLToPath(new URL("../../out/pty-host.exe", import.meta.url));
const maxInputSize = 1024 * 1024;
const outputFrame = 0x81;

function frame(type, payload = Buffer.alloc(0)) {
  const result = Buffer.allocUnsafe(5 + payload.length);
  result[0] = type;
  result.writeUInt32LE(payload.length, 1);
  payload.copy(result, 5);
  return result;
}

export const spawnShell = extensible("core.terminal.spawnShell", ({
  cols = 80,
  rows = 25,
  cwd = process.cwd(),
  env = process.env,
} = {}) => {
  if (!existsSync(hostPath)) {
    throw new Error("The native PTY host is missing; run `npm run build:pty` from node.");
  }
  validateSize(cols, rows);

  const host = spawn(hostPath, [String(cols), String(rows)], {
    cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const listeners = new Set();
  const decoder = new StringDecoder("utf8");
  let pending = Buffer.alloc(0);
  let outputError = null;
  let exitEvent = null;
  let errorText = "";
  let inputClosed = false;
  let currentCols = cols;
  let currentRows = rows;

  function reportExit(event) {
    exitEvent = event;
    for (const listener of listeners) {
      listener(event);
    }
    listeners.clear();
  }

  function fail(error) {
    if (outputError === null) {
      outputError = error;
    }
    host.kill();
  }

  function deliverOutput(text) {
    if (text) {
      for (const listener of dataListeners) {
        listener(text);
      }
    }
  }

  const dataListeners = new Set();
  host.stdout.on("data", (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 5) {
      if (pending[0] !== outputFrame) {
        fail(new Error("The native PTY host sent an invalid output frame."));
        return;
      }
      const length = pending.readUInt32LE(1);
      if (length > maxInputSize) {
        fail(new Error("The native PTY host sent an oversized output frame."));
        return;
      }
      if (pending.length < 5 + length) {
        return;
      }
      deliverOutput(decoder.write(pending.subarray(5, 5 + length)));
      pending = pending.subarray(5 + length);
    }
  });
  host.stderr.setEncoding("utf8");
  host.stderr.on("data", (chunk) => {
    errorText = (errorText + chunk).slice(-4096);
  });
  host.stdin.on("error", (error) => {
    if (!inputClosed && error.code !== "EPIPE") {
      fail(error);
    }
  });
  host.on("error", (error) => {
    fail(error);
    reportExit({ exitCode: 1, signal: null, error });
  });
  host.on("close", (code, signal) => {
    inputClosed = true;
    deliverOutput(decoder.end());
    if (pending.length > 0) {
      if (outputError === null) {
        outputError = new Error("The native PTY host ended with an incomplete output frame.");
      }
    }
    const error = outputError ?? (errorText ? new Error(errorText.trim()) : null);
    reportExit({ exitCode: code ?? 1, signal, error });
  });

  function send(data) {
    if (inputClosed || host.stdin.destroyed) {
      throw new Error("The terminal session has ended.");
    }
    host.stdin.write(data);
  }

  function write(data) {
    if (typeof data !== "string") {
      throw new TypeError("Terminal input must be a string.");
    }
    const input = Buffer.from(data, "utf8");
    for (let offset = 0; offset < input.length; offset += maxInputSize) {
      send(frame(1, input.subarray(offset, offset + maxInputSize)));
    }
  }

  function resize(nextCols, nextRows) {
    validateSize(nextCols, nextRows);
    const control = Buffer.allocUnsafe(5);
    control[0] = 2;
    control.writeUInt16LE(nextCols, 1);
    control.writeUInt16LE(nextRows, 3);
    send(control);
    currentCols = nextCols;
    currentRows = nextRows;
  }

  function kill() {
    if (!inputClosed && !host.stdin.destroyed) {
      inputClosed = true;
      host.stdin.end(Buffer.from([3]));
    }
  }

  return {
    get cols() {
      return currentCols;
    },
    get rows() {
      return currentRows;
    },
    write,
    resize,
    kill,
    onData(listener) {
      dataListeners.add(listener);
      return { dispose: () => dataListeners.delete(listener) };
    },
    onExit(listener) {
      if (exitEvent) {
        listener(exitEvent);
        return { dispose() {} };
      }
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
});

function validateSize(cols, rows) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) ||
      cols < 1 || cols > 32767 || rows < 1 || rows > 32767) {
    throw new RangeError("Terminal dimensions must be integers between 1 and 32767.");
  }
}
