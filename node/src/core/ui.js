import { extensible } from "./extensions.js";

export const write = extensible("core.ui.write", (text = "", error = false, end = "\n") => {
  if (typeof text !== "string" || typeof end !== "string") {
    throw new TypeError("Output text and line ending must be strings");
  }
  const stream = error ? process.stderr : process.stdout;
  stream.write(text + end);
});

export const fail = extensible("core.ui.fail", (error) => {
  const message = error instanceof Error ? error.message : String(error);
  write(`Error: ${message}`, true);
});
