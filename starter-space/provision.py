#!/usr/bin/env python3
"""Provision the Quickstart starter space.

Idempotent, using only the Python standard library and the Morpheus HTTP API:

- a field that is missing is added, with its starter value;
- a field that already exists is left alone, so edits made in Notes, the Map
  or Iris survive provisioning;
- hooks and the heartbeat's schedule are refreshed from the definitions here.

The five starter entities are the only things this script touches. Delete them
with ./scripts/reset, which calls this script again afterwards.
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CONTEXT = "https://sodea.org/context/1"

STATS_HOOK = '''def run(obj, params, save, load, delete):
    body = str(obj.get("body") or "")
    return {"words": len(body.split()), "characters": len(body), "children": len(obj.get("children") or [])}
'''

MARK_REVIEWED_HOOK = '''def run(obj, params, save, load, delete):
    obj["reviewed"] = params.get("at") or "just now"
    save(obj)
    return {"reviewed": obj["reviewed"]}
'''

HEARTBEAT_HOOK = '''def run(obj, params, save, load, delete):
    obj["ticks"] = int(obj.get("ticks") or 0) + 1
    save(obj)
    return {"ticks": obj["ticks"]}
'''

WORKSPACE_BODY = (
    "This note, the three beside it and the heartbeat are entities in one space.\n\n"
    "Open the Map to see them as a graph. Edit any of them here, then reload the Map: "
    "the node carries the new text, because there is only one copy of it."
)
QUESTION_BODY = (
    "Whether information can hold its own identity, history and behaviour, independently "
    "of the applications that read it.\n\n"
    "Everything in this workspace is one entity per thing: these notes are not rows in "
    "Notes, and the Map is not a separate database."
)
DECISION_BODY = (
    "Two applications, one entity. Notes edits it as text; the Map edits its position "
    "and its place in the tree.\n\n"
    "Neither application owns it. Close both and the entity is still here."
)
EXPERIMENT_BODY = (
    "An entity that acts without an application: it carries a schedule and a hook, and "
    "the server ticks it every five seconds whether or not anything is open.\n\n"
    "Watch the count on the launchpad. Stop the server, start it again, and it resumes "
    "from where it was."
)

# 'fixed' fields are set to the starter value on every run; 'keep' fields are written
# only when absent. Hooks and schedules are always refreshed.
STARTER = [
    {
        "id": "urn:dev:quickstart:workspace",
        "fixed": {"@context": CONTEXT, "@type": "Note", "slug": "workspace"},
        "keep": {
            "title": "Your workspace",
            "body": WORKSPACE_BODY,
            "x": 0,
            "y": 0,
            "children": [
                "urn:dev:quickstart:question",
                "urn:dev:quickstart:decision",
                "urn:dev:quickstart:experiment",
            ],
        },
        "hooks": {"stats": STATS_HOOK},
    },
    {
        "id": "urn:dev:quickstart:question",
        "fixed": {"@context": CONTEXT, "@type": "Note", "slug": "question"},
        "keep": {
            "title": "What are we exploring?",
            "body": QUESTION_BODY,
            "x": -260,
            "y": 120,
            "parents": ["urn:dev:quickstart:workspace"],
        },
    },
    {
        "id": "urn:dev:quickstart:decision",
        "fixed": {"@context": CONTEXT, "@type": "Note", "slug": "decision"},
        "keep": {
            "title": "Keep the entity, change the interface",
            "body": DECISION_BODY,
            "x": 0,
            "y": 120,
            "parents": ["urn:dev:quickstart:workspace"],
        },
        "hooks": {"markReviewed": MARK_REVIEWED_HOOK},
    },
    {
        "id": "urn:dev:quickstart:experiment",
        "fixed": {"@context": CONTEXT, "@type": "Note", "slug": "experiment"},
        "keep": {
            "title": "The heartbeat",
            "body": EXPERIMENT_BODY,
            "x": 260,
            "y": 120,
            "parents": ["urn:dev:quickstart:workspace"],
        },
    },
    {
        "id": "urn:dev:quickstart:heartbeat",
        "fixed": {
            "@context": CONTEXT,
            "@type": "Heartbeat",
            "title": "Heartbeat",
            "slug": "heartbeat",
            "note": "A scheduled entity. The count belongs to the entity, not to the server process.",
        },
        "keep": {"ticks": 0},
        "schedule": {"hook": "onTick", "interval": "5s"},
        "hooks": {"onTick": HEARTBEAT_HOOK},
    },
]


def request(base, key, method, path, payload=None):
    headers = {"Accept": "application/json"}
    if key:
        headers["X-API-Key"] = key
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(base.rstrip("/") + path, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            if not raw:
                return resp.status, None
            try:
                return resp.status, json.loads(raw)
            except ValueError:
                return resp.status, raw
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        if exc.code == 404:
            return 404, None
        raise RuntimeError("HTTP %s for %s %s: %s" % (exc.code, method, path, raw[:300])) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError("Cannot reach %s — is the server running? (%s)" % (base, exc.reason)) from exc


def object_path(identity, full=False):
    path = "/objects/" + urllib.parse.quote(identity, safe=":")
    return path + ("?full=1" if full else "")


def merged_document(spec, identity, existing):
    doc = dict(existing) if isinstance(existing, dict) else {"@context": CONTEXT, "@id": identity}
    if not isinstance(existing, dict):
        doc["@id"] = identity
    for key, value in spec.get("fixed", {}).items():
        doc[key] = value
    for key, value in spec.get("keep", {}).items():
        if key not in doc:
            doc[key] = value

    private = doc.get("_private")
    if not isinstance(private, dict):
        private = {}
    hooks = private.get("hooks")
    if not isinstance(hooks, dict):
        hooks = {}
    for name, code in spec.get("hooks", {}).items():
        hook = hooks.get(name)
        hook = dict(hook) if isinstance(hook, dict) else {}
        hook["language"] = "python"
        hook["code"] = code
        hooks[name] = hook
    if hooks:
        private["hooks"] = hooks
    if spec.get("schedule"):
        private["schedule"] = dict(spec["schedule"])
    if private:
        doc["_private"] = private
    return doc


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base", default=os.environ.get("MORPHEUS_URL", "http://127.0.0.1:5070"),
                        help="Morpheus base URL (default: $MORPHEUS_URL or http://127.0.0.1:5070)")
    parser.add_argument("--key", default=os.environ.get("MORPHEUS_API_KEY", "dev-key-123"),
                        help="development API key (default: $MORPHEUS_API_KEY or dev-key-123)")
    args = parser.parse_args()
    base = args.base.rstrip("/")

    # Fail early with a clear message if the server is not answering.
    try:
        request(base, args.key, "GET", "/health/ready")
    except RuntimeError as exc:
        print("The server is not reachable at %s. Start it with ./scripts/start" % base, file=sys.stderr)
        print("(%s)" % exc, file=sys.stderr)
        return 1

    print("Provisioning %s" % base)
    for spec in STARTER:
        identity = spec["id"]
        status, existing = request(base, args.key, "GET", object_path(identity, full=True))
        if status == 404:
            existing = None
        doc = merged_document(spec, identity, existing)
        if existing is None:
            status, _ = request(base, args.key, "PUT", object_path(identity), doc)
            print("  created    %s" % identity)
        elif doc != existing:
            status, _ = request(base, args.key, "PUT", object_path(identity), doc)
            print("  updated    %s" % identity)
        else:
            print("  unchanged  %s" % identity)
    print("Starter space ready: %d entities." % len(STARTER))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
