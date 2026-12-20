# Exploring

Five things worth doing, and what each one shows.

## 1. The entity that acts by itself

Open the launchpad and watch the heartbeat. It is an entity, not a process: the server holds a schedule on it and runs
its `onTick` hook every five seconds.

```bash
curl http://127.0.0.1:5070/objects/urn:dev:quickstart:heartbeat
./scripts/stop && ./scripts/start
curl http://127.0.0.1:5070/objects/urn:dev:quickstart:heartbeat
```

The count does not restart, because the count belongs to the entity and the entity is in `data/`.

**What it shows.** Activity does not have to belong to an application or to a session. The entity carries its own
behaviour, and the server is only the place where it runs.

## 2. One entity, two applications

Open Notes. Change the title of *Keep the entity, change the interface* to anything you like, and save. Now open the
Map. The node has changed.

**What it shows.** There is no copy. Both applications read the same object from the same space, and the second one
sees the change immediately because it is the same information — not because it synchronised with anything.

Now open the object editor (`/iris/`) and find the same entity: the history holds your edit, with its time.

## 3. A method that belongs to the entity

```bash
curl -X POST http://127.0.0.1:5070/objects/urn:dev:quickstart:workspace/hooks/stats \
     -H 'X-API-Key: dev-key-123' -H 'Content-Type: application/json' -d '{}'
```

The `stats` hook counts the words in the entity's own body and the number of children it has. Nothing outside the
entity knows how to do that.

**What it shows.** The distance between an application and the information is what usually makes integration
expensive. Here the method travels with the thing it is about.

## 4. A method that writes, and leaves a trace

```bash
curl -X POST http://127.0.0.1:5070/objects/urn:dev:quickstart:decision/hooks/markReviewed \
     -H 'X-API-Key: dev-key-123' -H 'Content-Type: application/json' -d '{"at":"this morning"}'

curl http://127.0.0.1:5070/objects/urn:dev:quickstart:decision/history
```

**What it shows.** Change is a first-class event: the entity keeps the earlier versions, so "what did this say
yesterday" is a question the space can answer.

## 5. Provisioning that does not destroy

Edit a note in the application. Then run `./scripts/provision` again and reload.

Your edit is still there. Provisioning fills in only fields that are missing and refreshes hooks and the schedule; it
does not overwrite existing fields, so redeployment is safe on a living space.

Now run `./scripts/reset`. The five starter entities go back to their initial state and everything you created
yourself stays.

**What it shows.** Provisioning and runtime data are different things, and an environment can distinguish them.

---

## Somewhere to go next

- Add a sixth entity with `curl -X PUT`, and give it a `to_text` hook so the object editor renders it.
- Write your own provisioning script in Python against the HTTP API — `starter-space/provision.py` is a short
  example of the same pattern.
- Point a second application at the same space — a page that reads `/objects?type=Note` is enough.
- Change the heartbeat's interval in the `schedule` in `starter-space/provision.py`, provision again, and watch it
  speed up.
