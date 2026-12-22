import { command, listCommands, runCommand } from "./core/commands.js";
import { start } from "./core/kernel.js";
import { fail, write } from "./core/ui.js";

if (Number(process.versions.node.split(".")[0]) < 22) {
  write(`Warning: Node.js ${process.versions.node} is below 22 and may be insecure or incompatible.`, true);
}

command("help", "Show available commands")(() => {
  write("Commands:");
  for (const entry of listCommands().values()) {
    write(`  ${entry.name}    ${entry.description}`);
  }
});

async function main(args) {
  await start();
  if (args.length === 0) {
    throw new Error("Interactive sessions are not implemented yet.");
  }
  await runCommand(args.join(" "));
}

main(process.argv.slice(2)).catch((error) => {
  fail(error);
  process.exitCode = 1;
});
