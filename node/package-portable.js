import { packagePortable } from "./src/package-portable.js";

try {
  const directory = await packagePortable();
  console.log(`Portable bundle: ${directory}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
