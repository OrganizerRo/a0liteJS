import { after, extensible } from "./extensions.js";

const LIST_COMMANDS = "core.commands.listCommands";

export class Command {
  constructor(name, description, run, { aliases = [], options = {} } = {}) {
    this.name = name;
    this.description = description;
    this.run = run;
    this.aliases = aliases;
    this.options = options;
    this._extras = {};
  }
}

export const listCommands = extensible(LIST_COMMANDS, () => new Map());

export function command(name, description, options = {}) {
  return (run) => {
    const entry = new Command(name, description, run, options);
    after(LIST_COMMANDS)((call) => call.result.set(name, entry));
    return run;
  };
}

export const findCommand = extensible("core.commands.findCommand", (name) => {
  const commands = listCommands();
  if (commands.has(name)) {
    return commands.get(name);
  }
  return [...commands.values()].find((entry) => entry.aliases.includes(name));
});

export const runCommand = extensible("core.commands.runCommand", async (line) => {
  const trimmed = line.trim();
  const separator = trimmed.indexOf(" ");
  const name = separator < 0 ? trimmed : trimmed.slice(0, separator);
  const args = separator < 0 ? "" : trimmed.slice(separator + 1).trim();
  const entry = findCommand(name.replace(/^[/\-]+/, ""));
  if (!entry) {
    throw new Error(`Unknown command: ${name}`);
  }
  return await entry.run(args);
});
