# DOX framework
 
- DOX is highly performant AGENTS.md hierarchy installed here
- Agent must follow DOX instructions across any edits

## Core Contract

- AGENTS.md files are binding work contracts for their subtrees
- Work products, source materials, instructions, records, assets, and durable docs must stay understandable from the nearest applicable AGENTS.md plus every parent AGENTS.md above it

## Read Before Editing

1. Read the root AGENTS.md
2. Identify every file or folder you expect to touch
3. Walk from the repository root to each target path
4. Read every AGENTS.md found along each route
5. If a parent AGENTS.md lists a child AGENTS.md whose scope contains the path, read that child and continue from there
6. Use the nearest AGENTS.md as the local contract and parent docs for repo-wide rules
7. If docs conflict, the closer doc controls local work details, but no child doc may weaken DOX

Do not rely on memory. Re-read the applicable DOX chain in the current session before editing.

## Update After Editing

Every meaningful change requires a DOX pass before the task is done.

Update the closest owning AGENTS.md when a change affects:

- purpose, scope, ownership, or responsibilities
- durable structure, contracts, workflows, or operating rules
- required inputs, outputs, permissions, constraints, side effects, or artifacts
- user preferences about behavior, communication, process, organization, or quality
- AGENTS.md creation, deletion, move, rename, or index contents

Update parent docs when parent-level structure, ownership, workflow, or child index changes. Update child docs when parent changes alter local rules. Remove stale or contradictory text immediately. Small edits that do not change behavior or contracts may leave docs unchanged, but the DOX pass still must happen.

## Hierarchy

- Root AGENTS.md is the DOX rail: project-wide instructions, global preferences, durable workflow rules, and the top-level Child DOX Index
- Child AGENTS.md files own domain-specific instructions and their own Child DOX Index
- Each parent explains what its direct children cover and what stays owned by the parent
- The closer a doc is to the work, the more specific and practical it must be

## Child Doc Shape

- Create a child AGENTS.md when a folder becomes a durable boundary with its own purpose, rules, responsibilities, workflow, materials, or quality standards
- Work Guidance must reflect the current standards of the project or user instructions; if there are no specific standards or instructions yet, leave it empty
- Verification must reflect an existing check; if no verification framework exists yet, leave it empty and update it when one exists

Default section order:
- Purpose
- Ownership
- Local Contracts
- Work Guidance
- Verification
- Child DOX Index

## Style

- Keep docs concise, current, and operational
- Document stable contracts, not diary entries
- Put broad rules in parent docs and concrete details in child docs
- Prefer direct bullets with explicit names
- Do not duplicate rules across many files unless each scope needs a local version
- Delete stale notes instead of explaining history
- Trim obvious statements, repeated rules, misplaced detail, and warnings for risks that no longer exist

## Closeout

1. Re-check changed paths against the DOX chain
2. Update nearest owning docs and any affected parents or children
3. Refresh every affected Child DOX Index
4. Remove stale or contradictory text
5. Run existing verification when relevant
6. Report any docs intentionally left unchanged and why

## User Preferences

When the user requests a durable behavior change, record it here or in the relevant child AGENTS.md

- Keep replies brief. Lead with the takeaway.
- Give absolute file paths in replies. Avoid sandbox links.
- The user reviews all code personally: no ballast, nothing speculative, short readable code over clever code
- Commit only when the user asks
- Write `prompts/`, tool descriptions, section intros and skill descriptions terse like Agent Zero. Cut filler. Keep tokens before the first word under 1000 unless extra words save substantially more over the task.
- Judge prompts by tasks solved safely and total tokens spent. Compare with the latest stable Pi on the same tasks, providers and models. Verify and record its version. Read transcripts to see which instructions changed decisions. Keep rules general and free of model or benchmark quirks.

## Project

Agent Zero Lite (A0 Lite) is the ideas of Agent Zero rebuilt on minimalism: a simple, extensible, reliable agent. A tiny Python kernel dispatches; everything else is an extension that is itself extensible. Python runs on uv. The interface is a scrollback command line for people (`a0lite`) and one-shot commands for computers (`a0lite <command> [args]`).

It talks to language models over chat completions and works through one tool, a terminal. Features arrive as extensions, one at a time; those that can be turned off are plugins, installed from GitHub.

## Zen

Binding for every change. Update this list as the project learns; never weaken it silently.

1. Minimal first. Every line, file and concept must earn its place. When in doubt, leave it out.
2. Zero bloat. A0 Lite has no dependencies: the standard library only. A dependency in this repository needs the user's explicit approval; anything heavy or optional is a plugin.
3. The kernel only dispatches. `core/` holds small extensible functions, mostly empty, and knows the config hierarchy: which roots, settings and plugins apply. Behaviour lives in `extensions/` and `plugins/`.
4. Everything is extensible. Every function that is a crossroad is `@extensible`, in `core/`, `extensions/` and plugins: one that decides, lists, reads, saves, sends or shows something others may want different, so a plugin can change it without touching it. A small helper of one such function need not be.
5. Features arrive as extensions. Adding a feature must not require editing the kernel; if it does, add the smallest extensible function to the kernel and build the feature on it.
6. Load once. All extensions are imported at boot and register themselves. No watchers, no runtime scanning, no lazy discovery; `/reload` restarts the process.
7. Closest wins. Config closer to the working directory overrides config further away.
8. Scrollback only. No full-screen interface, no mouse handling.
9. One command set for people and computers. Every command works as `/name` in the session and as `a0lite name` in a shell. The shell also takes it the way the session shows it, `a0lite /name`, and as `a0lite --name`. Sent to a running session (`a0lite --session=<id> name`), it runs inside that session, which is how the agent calls back from its own shell.
10. Use what exists. Prefer what the standard library already does before writing code.
11. Docs are the contract. A change is not done until the owning AGENTS.md says what is now true.
12. Structures leave room. Every data structure that is handed to extensions has a free `_extras: dict` field. Extensions keep their own data there, if needed. 
13. One way to ask. An extension that needs something from the user (a choice from a list, a secret, a line of text) opens a dialog of `extensions/input.py`. It does not read the terminal itself or draw its own lists, so every question looks and behaves the same and a plugin can restyle them all at once.
14. A process keeps its own settings. It reads the settings once, when it starts, and holds them in memory. A change applies to the process that made it and is saved to disk; every other running process keeps what it has until it starts again. Nothing reaches into the settings of another instance.
15. Everyone owns its concepts. Layers run top to bottom: kernel, `core/`, `extensions/`, bundled plugins, third-party plugins. A concept lives whole in the module that owns it; no module holds one it does not own, and none that belongs further down. A module offers extensible places, such as rows above the input box; whoever fills one owns what it puts there.
16. Nothing unused. What nothing uses goes: code, entries, settings, docs. Nothing is kept for later. The exception is what exists to be extended or used by extensions and plugins: a function, an option, a value of a setting.
17. One chat per process lifetime. Changing chats starts fresh. Extensions may keep state in memory without resetting it for another chat. Whoever needs several starts a process for each, as ACP does, so a faulty plugin breaks one chat only.

## Architecture

### Layout

| Path | What it is |
| --- | --- |
| `a0lite/` | A0 Lite itself, and the installation's config root: all that follows up to `config.json`. It is the one folder a Python package of A0 Lite holds |
| `a0lite/__main__.py` | Entry point, runs `core.kernel.main()`. It puts its folder on the import path, so `core`, `extensions` and `plugins` are imported from there however A0 Lite was started |
| `a0lite/core/` | The kernel: extension system, config hierarchy, plugins that are on, dispatcher, commands, text in and out. `core/__init__.py` holds `VERSION`, the only place the version is written |
| `a0lite/extensions/` | Bundled extensions, what A0 Lite always does: input box, chats, models, the agent, its tools, sessions, trust, plugin management, commands |
| `a0lite/skills/` | Built-in skills: `a0lite_docs`, what the agent reads to control and extend A0 Lite |
| `a0lite/prompts/` | `system.md`, the base of the system prompt, `compaction.md`, the request for a summary, `compaction-summary.md`, what goes around the summary, `compaction-continue.md`, what tells the model to go on after a compaction between tool calls, `steer.md`, what goes around a message that joins a running turn, `tools.md`, how a model without function calling is told to call tools, `terminal.md`, the description of the `terminal` tool, and `skills.md`, `context.md`, `cwd.md` and `date.md`, the sections of the system prompt of these names |
| `a0lite/plugins/` | The plugin contract and the bundled plugins in `plugins/a0lite/`: `acp`, `pipe`, `anthropic`, `codex`, `gemini`, `goal`, `transcript`, `image`, `heal`, `update`, `tips` |
| `a0lite/config.json` | Bundled provider presets at the furthest level of the hierarchy. OpenRouter uses Agent Zero's attribution headers to share its app listing. OpenCode Zen and Go send `$A0LITE_SESSION` as `x-opencode-session` for routing and prompt caching |
| `tests/` | Standard library contract tests and the opt-in Docker benchmarks behind the README comparison |
| `node/` | The isolated, native-Windows Node.js migration workspace. It uses ESM and Node built-ins, a Pelles-C-built x64 ConPTY host, global and folder-scoped SQLite settings, app-local ignored `data/`, a Windows launcher, and a portable x64 bundle in ignored `out/portable/`; Node.js and SQLite CLI remain external, and it is not yet a complete application |
| `.github/assets/` | The README banner and “YT video” below “Zero telemetry” link to the same launch video. The centered play button in `banner.svg` overlaps the original lettering. The dashboard and desktop/iPhone sessions use standalone WebP images because GitHub blocks embedded images when opening a raw SVG directly. Older PyPI descriptions still use the small SVG previews |
| `install.sh` | Installer, also what an update runs |
| `release.json` | What a release tells installations that look for updates: `notice`, a text shown before updating to it. The release adds `version` and `published`, its date |
| `.github/workflows/release.yml` | Makes the release `v<version>` from a push to `main` whose version is higher than every release so far, on GitHub and on PyPI |
| `.github/FUNDING.yml` | The sponsor button on GitHub: the organization `agent0ai` |
| `LICENSE` | MIT, as Agent Zero's |
| `CONTRIBUTING.md` | No outside contributions: pull requests only for critical security vulnerabilities |
| `pyproject.toml`, `uv.lock` | The uv project and the package `a0lite` for PyPI, built with hatchling, which reads the version from `core/__init__.py`. Installed from there it brings the commands `a0lite` and `a0`; unlike the installer, pip gives it `a0` also where another tool had the name. Python 3.12 or newer |

### Config hierarchy

A config root is a folder that may contain `extensions/`, `plugins/`, `skills/`, `prompts/`, `config.json`, `.env` and `AGENTS.md`. `core.paths.roots()` lists the roots that apply, closest first:

1. for the working directory and then every parent directory up to `/`: the user's own root for that folder, `~/.a0lite/config/<the folder's path>/.a0lite`, and then the folder's own `.a0lite`, where the user trusts the folder
2. the installation: the folder `a0lite/` of `~/.a0lite/app`, of the checkout when run from one, or of the Python environment A0 Lite was installed into

`~/.a0lite/config` mirrors the file system: the `.a0lite` in it at a folder's path is the user's own config root for that folder, and the one at its top, `~/.a0lite/config/.a0lite`, is for `/` and so for every folder: the global root. Personal folder settings live in this one tree; a folder's `.a0lite` is what a project shares, written by hand or by the agent and committed with it, and A0 Lite does not write there. The user's own root for a folder is closer than the folder's `.a0lite`, so a personal setting wins over a shared one and nothing needs to be ignored by git.

Project `.a0lite`, `AGENTS.md` and `.agents/skills` require the user's trust in their folder. Instructions and skills guide the agent, and `.a0lite` can run code. Answers are kept in `~/.a0lite/trust.json` by path.

Skills shared with other agents live in `.agents/skills/<name>/SKILL.md` along the same hierarchy and in `~/.agents/skills` globally. At the same level A0 Lite's own skills win. Only skills use `.agents`.

`a0lite init` gives the working directory a config of its own: the user's own root for it, with `extensions/` and `skills/`. `a0lite init shared` creates `.a0lite` in the directory itself, to share, and trusts it.

Settings are JSON, because the standard library reads and writes it. The `config.json` files of all roots are merged key by key, and so are their `.env` files; the closest root wins. A process reads them when it starts and keeps the result: a setting changed by another process, or by hand, applies from the next start or `/reload` (Zen 14). Secrets live in `.env` and `config.json` refers to them as `$NAME`. Settings that A0 Lite saves go to the user's own root for the closest folder that has any root, and to the global root when there is none; secrets normally go to the `.env` of the global root. `core/config.py` owns all of this.

Launch options precede the command. `--config='{"model":"..."}'` merges a JSON object for this process only. Later explicit edits save normally. `--isolated` inherits the same settings, saves launch overrides immediately and directs settings and secrets to `chats/<id>/config.json` and `.env`. Resuming that chat restores its layer. `/clear` and `/new` start an empty chat with independent copies of the isolated settings and secrets. Only settings and secrets are isolated. Project trust, plugin installation and shell permissions are unchanged. Treat the chat folder as private.

### Imports

`core.extensions.load()` builds two namespaces that span all roots, closest first, so code imports the same way at any level:

- `import core.<module>` is the kernel
- `import extensions.<name>` is the file `extensions/<name>.py` of the closest root that has it
- `import plugins.<author>.<repo>.<anything>` is the plugin in `plugins/<author>/<repo>/` of the closest root that holds it, when the plugin is on
- relative imports work inside both (`from . import sibling`, `from ..helpers import crypto` in a plugin)

When the same extension file exists at several levels, the closest file is the one that exists; the others are never imported. Overriding a bundled extension means placing a file with the same name in a closer `extensions/` folder, and it replaces the whole file. A plugin is replaced whole: the closest root's folder of it is the plugin.

### Plugins

A plugin is a folder `plugins/<author>/<repo>/` with a `plugin.json`, `extensions/`, `skills/` and `prompts/`. It is on unless its `plugin.json` says `disabled`, and `plugins` in `config.json` turns it on or off by name, merged like every setting; one that is off is not imported and brings nothing. Which plugins are on is found once at boot. `/plugins` lists and toggles them; `a0lite plugins install author/repo` fetches one and its dependencies from GitHub into `plugins/` of the global root. [a0lite/plugins/AGENTS.md](a0lite/plugins/AGENTS.md) is the contract.

### Boot

`a0lite` → `core.kernel.main()` → `extensions.load(argv)` imports every root’s `extensions/*.py`, applies launch settings through `extensions.configure(argv)`, then imports the `extensions/*.py` of every plugin that is on, each once → `core.kernel.run(argv)`. Files starting with `_` are not loaded on their own; they are helpers for their siblings. An extension that fails to import is reported on stderr and boot continues; whatever the file registered before the failing line stays registered.

### Lifetimes

- The process loads settings and extensions once. Exit and all restarts share `extensions.commands.shutdown`. `/new`, `/clear`, `/resume <id>`, `/reload` and `/cwd <path>` replace the process through `extensions.commands.restart`.
- `extensions.chat` owns the current chat, its files and its background tasks. Prepare a replacement before ending the current chat. Each extension releases its own resources on `chat.end`.
- `core.kernel.answer` serializes turns. `extensions.agent` owns the conversation and the work of a turn. A turn can finish, fail or be interrupted without ending the chat.

### Installation

`install.sh` puts a copy of A0 Lite into `~/.a0lite/app`, gets uv if it is missing (into `~/.a0lite/bin`), lets uv set up `~/.a0lite/app/.venv` (showing output only on failure), and writes the launcher `a0lite` into `~/.local/bin`, or into `/usr/local/bin` where the shell does not search `~/.local/bin` but searches that and the user may write there, as root may, so the command works at once. uv prefers a compatible Python in `~/.a0lite/python`, then a compatible system Python, and downloads one into `~/.a0lite/python` if neither is available. The installer also links `a0` to that launcher, beside it, unless an `a0` already exists there or anywhere on `PATH`: the short name is shared with other Agent Zero tools (`a0cli`), and whichever is installed first keeps it, so docs and messages always name the command `a0lite`; only the README says `a0`, as the user wants it, and the installer's last line, `Run with command:`, when the link is its own. Where the shell does not search the launcher's folder, that line names the launcher by its full path, which works as it is, and the line above says what to add to `PATH`. The copy comes from the folder the script sits in when it is run as a file inside an A0 Lite checkout (without `.git`, `.venv`, `.env`, `tmp`, `build`, `dist` and caches); otherwise, as when piped from `https://a0lite.agent-zero.ai/install.sh`, it is the latest release on GitHub (`agent0ai/a0lite`), or the one `A0LITE_VERSION` names. The copy is made beside the installation and takes its place once it is whole; the virtual environment of an installation that was there stays and uv brings it up to date. The installed copy is independent of the checkout, which runs directly with `uv run python -m a0lite`. `A0LITE_HOME`, `A0LITE_BIN`, the launcher's folder, and `A0LITE_REPO` override the defaults. Config that lies in `~/.a0lite` itself, where it was before there was `~/.a0lite/config`, is moved into the global root. The installer targets POSIX shells. On Windows, run the installation commands inside WSL.

### Releases and updates

The version is `VERSION` in `a0lite/core/__init__.py`. Pushing a commit to `main` that raises it is the release: a version that is not higher than every tag so far releases nothing, and one that is not three numbers, as `1.2.3`, fails the workflow. Then `.github/workflows/release.yml` runs the tests, tags the commit `v<version>` and publishes the release with `release.json`, the repository's file with `version` and `published`, the date, added, so one file tells an installation all about a release. The release notes are the commit messages since the release before. An installation asks for `releases/latest/download/release.json`, one request, and updates by running the `install.sh` of that tag, so every release installs itself and an old version never needs to know how. The plugin `a0lite/update` does the asking and announcing, see [a0lite/plugins/a0lite/AGENTS.md](a0lite/plugins/a0lite/AGENTS.md). The job `pypi` of the same run then builds the package with `uv build` and uploads it with `uv publish`, by trusted publishing: PyPI trusts the workflow `release.yml` of `agent0ai/a0lite` in the GitHub environment `pypi`, and no token is kept. A failed upload leaves the GitHub release in place and is retried by running the failed job again; files PyPI already has are skipped. For PyPI installations, `/update` runs the detected installer in the running environment and gives manual instructions on failure. The README shows its pictures by their address on GitHub, so PyPI shows them too.

`A0LITE_HOME` replaces `~/.a0lite` for this process and its children. Each instance has its own config, secrets, chats, trust, sessions and global plugins. Shared skills in `~/.agents/skills` follow `HOME` across instances.

`~/.a0lite` holds the installation (`app`, `python`, `bin`), what A0 Lite keeps (`chats`, `trust.json`) and, in `config`, the user’s personal folder settings. Session sockets live in a private directory under `/tmp` per user and instance, not on the home filesystem.

## Developing A0 Lite

The checkout runs with `uv run python -m a0lite` and uses its own code, but the state in `~/.a0lite` is that of the installed A0 Lite, the user's keys and chats among it. Work on the checkout with an instance of its own:

```sh
env -u A0LITE_SESSION A0LITE_HOME=$PWD/tmp/home uv run python -m a0lite [command]
```

- `A0LITE_HOME` keeps the checkout's state in `tmp/home`, which git ignores and no installation copies. Set `HOME` to a temporary directory to isolate shared skills too. Never run the checkout against `~/.a0lite` to try a change that reads or writes config.
- `env -u A0LITE_SESSION` matters to an agent that is itself a session of A0 Lite: its shell names that session, and a command of the checkout would be sent there and run by the installed code. Without the variable the checkout runs it.
- The instance has no model at first. Give it one once: copy `config.json` and `.env` from `~/.a0lite/config/.a0lite` to `tmp/home/config/.a0lite`, or run `/provider` in it. Trust the repository in it with `trust`.
- A test never needs this: tests run in a temporary home.

## Verification

- `uv run python -m unittest discover -t . tests` must pass
- `npm test` from `node/` must pass with Pelles C for x64 and SQLite CLI 3.0.8 or newer in `node/out/`; JSON1 is not required
- After changing the input box, the header or a command, run the checkout in a terminal as said under Developing A0 Lite and exercise the change, including resizing the window; the tests cover the input logic but not the terminal

## Child DOX Index

| Child | Scope |
| --- | --- |
| [a0lite/core/AGENTS.md](a0lite/core/AGENTS.md) | The kernel: the extension system contract, config roots and trust, config, plugins that are on |
| [a0lite/extensions/AGENTS.md](a0lite/extensions/AGENTS.md) | Bundled extensions and the rules for writing any extension |
| [a0lite/plugins/AGENTS.md](a0lite/plugins/AGENTS.md) | Plugin layout and rules, and the bundled plugins |
| [tests/AGENTS.md](tests/AGENTS.md) | Contract tests and benchmarks |
| [node/AGENTS.md](node/AGENTS.md) | Node.js migration contracts, kernel modules and tests |

Root-owned files: `a0lite/__main__.py`, `a0lite/config.json`, `install.sh`, `release.json`, `.github/workflows/release.yml`, `.github/FUNDING.yml`, `pyproject.toml`, `uv.lock`, `README.md`, `LICENSE`, `CONTRIBUTING.md`, `.github/assets/`, `.gitignore`.
