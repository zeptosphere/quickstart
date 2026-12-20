# Zeptosphere Quickstart

A working entity space on your own machine, in about ten minutes.

You get a server, an object editor and a small workspace of entities that two applications share. Everything
runs locally. Nothing needs an account, a key or a network service.

The point of it is not the applications. It is that the notes you will edit are **entities** — they have their own
identity and history, they exist whether or not an application is open, and one of them acts on a schedule without
anyone asking it to.

---

## What you need

- **Python 3.10 or newer** (the server and the small provisioning script)
- **git**

Linux and macOS are what has been tested. Windows works through WSL2 and has not been tested natively.

## Install

```bash
git clone https://github.com/zeptosphere/quickstart.git
cd quickstart
./scripts/install
```

`install` fetches the server at a pinned commit, creates a Python environment, writes `config/config.json` and
prepares the directories. It is safe to run again: it repairs what is missing and never touches the entity store.

### While the repositories are private

`install` clones one other repository, so a private preview needs a credential. Any one of these works:

```bash
# 1. a token with read access to the organisation, used for both clones
export GITHUB_TOKEN=...            # the same token that clones this repository
./scripts/install

# 2. GitHub's own client, once
gh auth login && gh repo clone zeptosphere/quickstart

# 3. SSH, if a key is registered on the account
git clone git@github.com:zeptosphere/quickstart.git
```

If `git` answers *"Invalid username or token"*, it is offering a stale credential from the keychain — usually a
revoked token. Clear it and authenticate again:

```bash
printf 'protocol=https\nhost=github.com\n\n' | git credential-osxkeychain erase
```

Once the repositories are public, none of this is needed.

## Start

```bash
./scripts/start        # http://127.0.0.1:5070
./scripts/provision    # create the starter entities
```

Then open **http://127.0.0.1:5070/launchpad/**

| | |
|---|---|
| `/launchpad/` | the entrance: links to everything, plus the live state |
| `/notes/` | the entities as notes you can edit |
| `/map/?type=Note` | the same entities as a graph |
| `/iris/` | the object editor: fields, behaviour, history |
| `/shell/` | the space as directories and fields |
| `/objects` | the API, as JSON |

## The first ten minutes

1. **Look.** Open the launchpad. Note the heartbeat counting: an entity ticking every five seconds with no
   application running.
2. **Edit.** Open Notes, change the title or the text of *The heartbeat*. Save.
3. **Cross over.** Open the Map. The node carries the new title. Two applications, one entity — not two copies that
   happen to agree.
4. **Inspect.** Open the object editor and find the same entity. Its history shows the edit you just made.
5. **Experiment.** Try the API:

```bash
curl http://127.0.0.1:5070/objects/urn:dev:quickstart:workspace
curl -X POST http://127.0.0.1:5070/objects/urn:dev:quickstart:workspace/hooks/stats \
     -H 'X-API-Key: dev-key-123' -H 'Content-Type: application/json' -d '{}'
```

The second is an entity's own method: it computes from the entity's state and returns the result. The method belongs
to the entity, not to any application.

## What is in the starter space

Five entities, and one graph:

| Entity | What it shows |
|---|---|
| `workspace` | a note that is also the root of the map, with a `stats` method |
| `question` | a child note — the same object in Notes and in the Map |
| `decision` | a child note with a method that writes, so its history grows |
| `experiment` | a child note about the heartbeat |
| `heartbeat` | an entity with a schedule: it ticks every five seconds, and its count survives a restart |

Editing any field that a person would edit is preserved when you provision again: provisioning fills in fields that
are missing and leaves existing fields alone, while hooks and the heartbeat's schedule are refreshed from
`starter-space/provision.py`. `./scripts/reset` is the only thing that deletes, and it deletes only these five.

## Commands

| Command | What it does |
|---|---|
| `./scripts/install` | fetch components, build the environment, write the config |
| `./scripts/start` | start the server in the background (port 5070) |
| `./scripts/stop` | stop it; the entities stay |
| `./scripts/status` | whether it runs, on which port, how many entities, store size |
| `./scripts/provision` | create or update the starter entities (standard-library Python; no Node.js) |
| `./scripts/reset` | delete the starter entities and provision them again (`--keep` to skip the delete) |
| `./tests/acceptance.sh` | the twelve checks a release has to pass |

## Configuration

`config/config.json`, written by `install`. The parts worth knowing:

| key | meaning |
|---|---|
| `storage_path` | where the entities live — `data/`, a file per entity |
| `dev_api_key` | the development key; `dev-key-123`, the server's documented default |
| `auth_mode` | `dev`: reads are open, writes need the key |
| `mounts` | the applications served at `/notes/`, `/map/`, `/launchpad/` |
| `shell_private` | `true` here: the editor and the shell read the operator view, including `_private` — hooks, schedules, ownership. It declares the space single-user; leave it `false` on anything shared. |
| `port` | change it here and in `.run/port`, or set `PORT` when you start |

The server binds to **127.0.0.1** only. Do not expose it: the development key is public knowledge, and the server is
experimental.

## Your own data, and your own applications

Everything in `data/` is the space. Back it up by copying the directory; restore it by putting it back. The
applications hold no state of their own — every one of them reads and writes the same entities.

To add an application, put it in `apps/` and add a line to `mounts`. It needs no framework: the API is HTTP and JSON.

## What this version does not do

- **No browser-native runtime.** The server is Python and runs locally; the guided experiences that need everything
  in the page are not in this release.
- **No federation**, no multiple servers, no ONE Record.
- **No authentication beyond the development key.** That is deliberate for a local starting point.
- **No container image.** Docker Compose was evaluated and left out of this release: there was no Docker environment
  in which to verify it, and an unverified `compose.yaml` is worse than none. The native route above is the supported
  one. A container is worth adding when it can be tested.
- **No licence yet.** The repositories are private until that decision is recorded, so this distribution cannot be
  redistributed.

## Documentation

- [`docs/exploration.md`](docs/exploration.md) — what to try, and what each experiment demonstrates
- [`docs/troubleshooting.md`](docs/troubleshooting.md) — when it will not start, will not answer, or has forgotten
  something

## Versions

Pinned in `manifest.json`: Morpheus at a commit. `tests/acceptance.sh` fails if the vendor tree and the manifest
disagree. The starter space is provisioned by `starter-space/provision.py`, which uses Python's standard library and
the Morpheus HTTP API; no separate provisioning tool or Node.js is needed.
