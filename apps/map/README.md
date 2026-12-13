# Map

A map of topics, not of places: each topic carries an **x and y of its own**, so the arrangement is
data rather than something each reader's screen decides. Move a topic and the new position is
saved; everyone who opens the map sees the same shape.

- `GET /objects?type=Topic&full=1` — the topics and their positions, on load
- `PUT /objects/<@id>` — a moved topic, written back
- `GET /objects/<@id>?full=1` — one topic, when it is opened

The drawing is SVG made in the page; there is no tile server and no external request. Serve it, or
open it from any static host, and set the server address in the setup sheet.
