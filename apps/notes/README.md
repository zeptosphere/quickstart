# Notes

A note is an entity with an identity of its own: it is created once, edited in place, and its
earlier wordings remain in the history.

- `GET /objects?type=Note` — the list, on load
- `PUT /objects/<@id>` — save a body
- `GET /objects/<@id>/history` — earlier versions, shown beside the note
- `GET /objects/<@id>/render` — the server's own rendering, where a hook provides one

`markdown.js` is the only note-specific code; everything else is the contract. Serve it, or open it
from any static host, and set the server address in the setup sheet.
