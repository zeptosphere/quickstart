# Troubleshooting

## It will not start

`./scripts/start` prints the last lines of `logs/server.log` when the server does not become ready. The three
frequencies:

**`Address already in use`** — something is on the port. Start elsewhere:

```bash
PORT=5071 ./scripts/start
```

and use `PORT=5071` for the other commands, or delete `.run/port` and start again.

**`Another Morpheus is already using …/data`** — the file store allows one server at a time, deliberately: two
processes on one store interleave writes. Stop the other one (`./scripts/stop`), or use a second copy of the
directory for a second environment.

**`Configuration error`** — `config/config.json` is malformed. Deleting it and running `./scripts/install` rewrites a
fresh one; the entities in `data/` are unaffected.

## It starts but the pages are empty

Check in this order:

```bash
curl http://127.0.0.1:5070/health/ready      # is it alive
curl http://127.0.0.1:5070/objects           # does the space have anything in it
./scripts/provision                          # create the starter entities
```

If `/objects` returns `{"@graph": []}`, the space is empty — provision it. If the page is blank while the API answers,
the browser cached an old application: reload with a hard refresh.

## The Map shows nothing, or asks to sign in

The map needs the full view of each entity, which requires the development key. It is set in `apps/map/app.js`
(`DEV_KEY = "dev-key-123"`). If you changed `dev_api_key` in `config/config.json`, change it there too — or set
`DEV_KEY = ""` if your server runs without authentication.

## A save failed with 401

Writes need the key. The applications send `X-API-Key: dev-key-123`; a `curl` needs it too:

```bash
curl -X PUT http://127.0.0.1:5070/objects/<@id> \
     -H 'X-API-Key: dev-key-123' -H 'Content-Type: application/json' -d @entity.json
```

## The heartbeat stopped counting

Either the entity or its schedule is missing. Both are visible:

```bash
curl "http://127.0.0.1:5070/objects/urn:dev:quickstart:heartbeat?full=1" -H 'X-API-Key: dev-key-123'
```

Look for `_private.schedule` and the `onTick` hook. If either is absent, provision again:
`node vendor/provisioning/proteus/proteus.js starter-space/proteus/behaviour.proteus http://127.0.0.1:5070 --key=dev-key-123`.

A schedule of `5s` is intentional; if you want it faster, change the interval in `behaviour.proteus` and provision again.

## Provisioning says "managed by somebody-else.proteus"

The object was first written by another script. Either use the script that owns it, or take ownership explicitly:

```bash
node vendor/provisioning/proteus/proteus.js starter-space/proteus/setup.proteus http://127.0.0.1:5070 --key=dev-key-123 --take-ownership
```

## I have broken something and want the starting point back

```bash
./scripts/reset
```

deletes the five starter entities and provisions them again. It does not touch anything you created yourself, and it
does not delete `data/`. To go back to an absolutely empty space:

```bash
./scripts/stop
rm -rf data
./scripts/start && ./scripts/provision
```

## Where the logs are

| File | What is in it |
|---|---|
| `logs/server.log` | everything the server prints, including hook errors |
| `.run/pid`, `.run/port` | what is running, and on which port |

A hook that fails does not take the server down: the error appears in `logs/server.log` and in the response of the
request that invoked it.

## Starting from scratch

```bash
./scripts/stop
rm -rf vendor .venv config/config.json data logs .run
./scripts/install && ./scripts/start && ./scripts/provision
```

That is the same sequence a new machine goes through.
