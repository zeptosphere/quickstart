// Notes — a browser front end for Note objects in Morpheus.
//
// Reads are public; writes carry the API key. A note is one object:
//   { "@type": "Note", "title": …, "body": …, "created": …, "updated": … }
// Editing sends the object back whole, because PUT replaces: whatever is not in
// the payload is gone. So the loaded object is kept and only the edited fields
// are replaced on top of it.

// The app is served from the same origin as the space, behind the same login, so
// there is nothing to configure. An older version of this page kept a server
// address in localStorage; on a phone that survived the change and pointed the app
// at a host that no longer answers, which looked exactly like "no notes". Those keys
// are cleared once, here, so the page heals itself.
const STALE_KEYS = ["notes.server", "notes.key"];
try {
  for (const name of STALE_KEYS) localStorage.removeItem(name);
} catch (err) {
  /* private mode: nothing stored, nothing to clear */
}

const DEFAULT_KEY = "dev-key-123";
const CFG = {
  get server() {
    return location.origin.replace(/\/+$/, "");
  },
  get key() {
    return DEFAULT_KEY;
  },
};

const el = (id) => document.getElementById(id);
const ui = {
  state: el("state"), filter: el("filter"), help: el("help"),
  list: el("list"), empty: el("empty"), new: el("new"), reload: el("reload"),
  editor: el("editor"), placeholder: el("placeholder"), title: el("title"),
  body: el("body"), save: el("save"), del: el("delete"), meta: el("meta"),
  back: el("back"), settings: el("settings"), fields: el("fields"),
  editorLabel: el("editor-label"), preview: el("preview"), mode: el("mode"),
  image: el("image"), imagefile: el("imagefile"),
  objectview: el("objectview"), objBack: el("obj-back"), objLabel: el("obj-label"),
  objTitle: el("obj-title"), objId: el("obj-id"), objMeta: el("obj-meta"),
  objBody: el("obj-body"),
  tags: el("tags"), taginput: el("taginput"), tagfilter: el("tagfilter"),
  popup: el("popup"), popupType: el("popup-type"), popupTitle: el("popup-title"),
  popupId: el("popup-id"), popupBody: el("popup-body"), popupClose: el("popup-close"),
};

// On a phone the app is one pane at a time; on a desktop both panes show and the
// view attribute changes nothing.
function setView(view) {
  document.body.dataset.view = view;
}

let notes = [];
let current = null;      // the object as the server last returned it
let dirty = false;
let editorOpen = false;  // a note or a draft is open, whether or not it is on screen
let currentTags = [];    // tags of the note being edited
// Tags are three-state: neutral, include, exclude. "lawsoflife" starts excluded so
// the laws do not bury the notes; a chip click cycles include -> exclude -> off.
let tagFilter = loadTagFilter();
let activeTag = null;    // kept for the old single-tag behaviour in saved state

function loadTagFilter() {
  // A tag filter is a view, not a setting. Persisting it meant a shelf chosen one
  // session ago could hide every note in the next one, with nothing on screen to say
  // why. It starts clean; the default keeps the Laws of Life out of the notes list.
  try {
    localStorage.removeItem("notes.tagFilter");
  } catch (e) { /* private mode */ }
  return { include: [], exclude: ["lawsoflife"] };
}

function saveTagFilter() {
  try { localStorage.setItem("notes.tagFilter", JSON.stringify(tagFilter)); } catch (e) {}
}

function tagState(tag) {
  if (tagFilter.include.includes(tag)) return "include";
  if (tagFilter.exclude.includes(tag)) return "exclude";
  return "off";
}

function cycleTag(tag) {
  const state = tagState(tag);
  tagFilter.include = tagFilter.include.filter((t) => t !== tag);
  tagFilter.exclude = tagFilter.exclude.filter((t) => t !== tag);
  if (state === "off") tagFilter.include.push(tag);
  else if (state === "include") tagFilter.exclude.push(tag);
  saveTagFilter();
  renderTagFilter();
  render();
}
let browsing = null;     // the object shown on the object page

// ------------------------------------------------------------------ help
// The help is a note like any other: it lives in the space, it can be edited,
// and the header button only takes you to it — creating it the first time.
const HELP_ID = "notes/help";
const HELP_BODY = [
  "A note is one object in the space. Write in the body, give it a title if you like, add tags, and press save — ⌘S does the same.",
  "",
  "REFERENCES",
  "",
  "An action, a full stop, then the urn. Each line below shows the syntax in code, then the same thing working:",
  "",
  "`go.urn:dev:notes:brief` — a link that takes you to the object as a page: go.urn:dev:notes:brief",
  "",
  "`popup.urn:dev:notes:brief` — a link that opens the object over this note: popup.urn:dev:notes:brief",
  "",
  "`insert.urn:dev:notes:clock` — the object's value, inside the sentence, read every time the note is drawn: the time now is insert.urn:dev:notes:clock",
  "",
  "A urn with no action, or one in backticks like `urn:dev:notes:brief`, stays text — nothing is guessed from it. Add `#short` or `#json` after a urn for another representation of it.",
  "",
  "LINKS",
  "",
  "Links are ordinary: https://sodea.org, or `[Sodea](https://sodea.org)` with a label of your choosing, or a host without a scheme such as www.example.com.",
  "",
  "FINDING THINGS",
  "",
  "The box above the list filters by title and body. The shelf under it filters by tag; click a tag to narrow, click it again to let go. The two combine.",
  "",
  "WHERE NOTES LIVE",
  "",
  "Every note is an object of type Note with a urn beginning `urn:dev:notes:`, kept by the Morpheus server at the address in setup. Reads are open; writing needs the key.",
].join("\n");

async function openHelp() {
  try {
    await api("GET", `/objects/${refPath(HELP_ID)}`);
    await open(HELP_ID);
  } catch (err) {
    const now = new Date().toISOString();
    try {
      await api("PUT", `/objects/${refPath(HELP_ID)}`, {
        "@context": "https://sodea.org/context/dev",
        "@type": "Note",
        title: "How this works",
        body: HELP_BODY,
        tags: ["help"],
        created: now,
        updated: now,
      });
      await open(HELP_ID);
      await load();
    } catch (e) {
      say(`cannot open the help — ${e.message}`, "bad");
    }
  }
}

// ---------------------------------------------------------------- transport
function headers(write) {
  const h = { "Content-Type": "application/ld+json" };
  if (write) h["X-API-Key"] = CFG.key;
  return h;
}

function refPath(ref) {
  // "notes/help" stays "notes/help"; an absolute id is escaped as one segment
  if (!ref.includes("/")) return encodeURIComponent(ref);
  return ref.split("/").map(encodeURIComponent).join("/");
}

async function api(method, path, body) {
  const res = await fetch(CFG.server + path, {
    method,
    headers: headers(method !== "GET"),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(data.msg || `HTTP ${res.status}`);
  return data;
}

function say(text, kind) {
  ui.state.textContent = text;
  ui.state.className = "label" + (kind === "bad" ? " bad" : "");
}

// ---------------------------------------------------------------- list
async function load() {
  try {
    const graph = await api("GET", "/objects?type=Note");
    notes = (graph["@graph"] || []).sort((a, b) =>
      String(b.updated || b.lastModified || "").localeCompare(String(a.updated || a.lastModified || "")));
    render();          // render() sets the count, filtered or not
  } catch (err) {
    say(`cannot read ${CFG.server}/objects — ${err.message}`, "bad");
  }
}

function normaliseTag(value) {
  return String(value || "").trim().replace(/^#/, "").replace(/\s+/g, "-").toLowerCase();
}

function renderTags() {
  for (const chip of ui.tags.querySelectorAll(".tag")) chip.remove();
  for (const tag of currentTags) {
    const el = document.createElement("span");
    el.className = "tag";
    el.innerHTML = `<span></span><button type="button" aria-label="remove tag">×</button>`;
    el.querySelector("span").textContent = tag;
    el.querySelector("button").onclick = () => {
      currentTags = currentTags.filter((t) => t !== tag);
      renderTags();
      dirty = true;
      ui.meta.textContent = current ? `v${current.version} · unsaved changes` : "not saved yet";
    };
    ui.tags.insertBefore(el, ui.taginput);
  }
}

function addTagFromInput() {
  const tag = normaliseTag(ui.taginput.value);
  ui.taginput.value = "";
  if (!tag || currentTags.includes(tag)) return;
  currentTags = [...currentTags, tag].sort();
  renderTags();
  dirty = true;
  ui.meta.textContent = current ? `v${current.version} · unsaved changes` : "not saved yet";
}

function allTags() {
  const counts = {};
  for (const note of notes) {
    for (const tag of note.tags || []) counts[tag] = (counts[tag] || 0) + 1;
  }
  return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
}

function renderTagFilter() {
  ui.tagfilter.innerHTML = "";
  const tags = allTags();
  if (!tags.length) return;
  for (const [tag, n] of tags) {
    const state = tagState(tag);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tagchip" + (state === "include" ? " on" : state === "exclude" ? " off" : "");
    b.title = state === "include" ? `${tag}: only notes with this tag (click to exclude)`
      : state === "exclude" ? `${tag}: notes with this tag are hidden (click to clear)`
      : `${tag}: click to include, again to exclude`;
    b.innerHTML = `<span class="sign">${state === "include" ? "+" : state === "exclude" ? "−" : ""}</span>` +
      `<span class="tag-name"></span><span class="n">${n}</span>`;
    b.querySelector(".tag-name").textContent = tag;
    b.onclick = () => cycleTag(tag);
    ui.tagfilter.appendChild(b);
  }
}

function matches(note, needle) {
  if (!needle) return true;
  const hay = `${note.title || ""} ${note.body || ""}`.toLowerCase();
  return hay.includes(needle.toLowerCase());
}

function render() {
  const needle = ui.filter.value.trim();
  const shown = notes.filter((n) => {
    if (!matches(n, needle)) return false;
    const tags = n.tags || [];
    if (tagFilter.include.length && !tagFilter.include.every((t) => tags.includes(t))) return false;
    if (tagFilter.exclude.some((t) => tags.includes(t))) return false;
    return true;
  });
  ui.list.innerHTML = "";
  for (const note of shown) {
    const li = document.createElement("li");
    li.className = "note" + (current && current["@id"] === note["@id"] ? " active" : "");
    li.innerHTML = `<span class="t"></span><span class="d"></span>`;
    li.querySelector(".t").textContent = note.title || "(untitled)";
    li.querySelector(".d").textContent = shortDate(note.updated || note.lastModified);
    if ((note.tags || []).length) {
      const tl = document.createElement("span");
      tl.className = "tags-line";
      tl.textContent = note.tags.join(" · ");
      li.appendChild(tl);
    }
    li.onclick = () => open(note["@id"]);
    ui.list.appendChild(li);
  }
  if (shown.length === 0 && notes.length > 0) {
    ui.empty.textContent = `A filter is hiding all ${notes.length} notes — clear the search box and the tag shelf.`;
  } else {
    ui.empty.textContent = "No notes yet. Press new and write one.";
  }
  ui.empty.hidden = shown.length > 0;
  ui.state.textContent = shown.length === notes.length
    ? `${notes.length} note${notes.length === 1 ? "" : "s"}`
    : `${shown.length} of ${notes.length}` + (shown.length === 0 ? " — filtered" : "");
  ui.state.className = "label";
  renderTagFilter();
}

function shortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

// ---------------------------------------------------------------- editor
async function open(id) {
  if (dirty && !confirm("Discard the unsaved changes?")) return;
  try {
    current = await api("GET", `/objects/${refPath(id)}`);
    editorOpen = true;
    dirty = false;
    ui.editor.hidden = false;
    ui.objectview.hidden = true;
    ui.placeholder.hidden = true;
    ui.title.value = current.title || "";
    ui.body.value = current.body || "";
    currentTags = [...(current.tags || [])];
    renderTags();
    ui.del.hidden = false;
    ui.meta.textContent = `v${current.version} · ${current.slug || current["@id"]}`;
    ui.editorLabel.textContent = "Note";
    setMode("read");
    setView("editor");
    render();
    if (!isNarrow()) ui.body.focus();
  } catch (err) {
    say(`cannot open — ${err.message}`, "bad");
  }
}

function startNew() {
  if (dirty && !confirm("Discard the unsaved changes?")) return;
  current = null;
  editorOpen = true;
  dirty = false;
  ui.editor.hidden = false;
  ui.objectview.hidden = true;
  ui.placeholder.hidden = true;
  ui.title.value = "";
  ui.body.value = "";
  currentTags = [];
  renderTags();
  ui.del.hidden = true;
  ui.meta.textContent = "not saved yet";
  ui.editorLabel.textContent = "New note";
  setMode("edit");
  ui.objectview.hidden = true;
  setView("editor");
  render();
  if (!isNarrow()) ui.title.focus();
}

// A new note needs an identity, and crypto.randomUUID exists only in a secure context. This Mac reaches
// the space at http://127.0.0.1:5010, which counts as secure; a phone reaching it at http://192.168.1.34:5010
// does not, so on the phone the call threw, nothing was sent, and the page said "not saved". getRandomValues
// is available in both contexts, so the identity is built from that here, with a last resort below it.
function newId() {
  const hex = [];
  if (window.crypto && crypto.randomUUID) {
    return `urn:uuid:${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;   // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80;   // variant
  for (const b of bytes) hex.push(b.toString(16).padStart(2, "0"));
  const h = hex.join("");
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

async function save() {
  const title = ui.title.value.trim();
  const body = ui.body.value;
  if (!title && !body.trim()) {
    say("nothing to save", "bad");
    return;
  }
  const now = new Date().toISOString();
  try {
    if (current) {
      const payload = { ...current, title, body, tags: currentTags, format: "markdown", updated: now };   // PUT replaces: send it whole
      const saved = await api("PUT", `/objects/${refPath(current["@id"])}`, payload);
      current = { ...payload, ...saved };
      ui.meta.textContent = `v${current.version} · saved ${new Date().toLocaleTimeString()}`;
    } else {
      const id = newId();
      const slug = `notes/${id.slice(-12).replace(/-/g, "").slice(0, 8)}`;
      const payload = {
        "@context": "https://sodea.org/context/dev",
        "@type": "Note",
        "format": "markdown",
        slug,
        title,
        body,
        tags: currentTags,
        created: now,
        updated: now,
      };
      const saved = await api("PUT", `/objects/${refPath(id)}`, payload);
      current = { ...payload, "@id": id, ...saved };
      ui.meta.textContent = `v${current.version} · created`;
      ui.del.hidden = false;
    }
    dirty = false;
    setMode(ui.body.hidden ? "read" : "edit");
    await load();
    say("saved", "ok");
  } catch (err) {
    say(`not saved — ${err.message}`, "bad");
  }
}

async function remove() {
  if (!current) return;
  if (!confirm(`Delete “${current.title || "this note"}”? The object is removed from the server.`)) return;
  try {
    await api("DELETE", `/objects/${refPath(current["@id"])}`);
    current = null;
    dirty = false;
    ui.editor.hidden = true;
    ui.placeholder.hidden = false;
    editorOpen = false;
    setView("list");
    await load();
  } catch (err) {
    say(`not deleted — ${err.message}`, "bad");
  }
}

// ---------------------------------------------------------------- wiring
// ------------------------------------------------------------------ links
// A note is text. Links are written as Markdown — [KLM](https://klm.com) — or as a
// bare https://… and are clickable in read mode. Everything else is escaped.
function protectCode(text) {
  const codes = [];
  const out = text
    .replace(/```[^\n]*\n[\s\S]*?```/g, (m) => {
      codes.push(m);                        // a whole fenced block, kept verbatim
      return `@@CODE${codes.length - 1}@@`;
    })
    .replace(/`([^`\n]+)`/g, (m, inner) => {
      codes.push(inner);
      return `@@CODE${codes.length - 1}@@`;
    });
  return { out, codes };
}

function restoreCode(html, codes) {
  if (!codes.length) return html;
  return html.replace(/@@CODE(\d+)@@/g, (m, i) => {
    const held = codes[Number(i)];
    const fence = String(held).match(/^```\s*([\w-]*)\n([\s\S]*?)```$/);
    if (fence) {
      const cls = fence[1] ? ` class="language-${fence[1]}"` : "";
      return `<pre><code${cls}>${escapeHtml(fence[2])}</code></pre>`;
    }
    return `<code>${escapeHtml(held)}</code>`;
  });
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function linkifyInline(text) {
  let html = escapeHtml(text);
  html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (m, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
  html = html.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (m, pre, url) => {
    const tail = (url.match(/[.,;:!?]+$/) || [""])[0];
    const clean = tail ? url.slice(0, -tail.length) : url;
    return `${pre}<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${tail}`;
  });
  // Every reference says what it does. The verb is short and comes first:
  //   go.urn:…      navigate to it
  //   popup.urn:…   read it over the note
  //   insert.urn:…  its value, inline (handled before this, at render time)
  // A urn with no verb is just text — the action is not guessed.
  html = html.replace(
    /\b(go|popup)\.((?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+|urn:[A-Za-z0-9:_-]+)(#[A-Za-z0-9_-]+)?/g,
    (m, act, urn, frag) => {
      const as = frag ? frag.slice(1) : "";
      return `<a href="#" class="urnref" data-action="${act}" data-urn="${urn}"` +
        (as ? ` data-as="${as}"` : "") + ` data-raw="${m}">` +
        `<span class="act">${act}</span> <span class="u">${urn}${frag || ""}</span></a>`;
    });
  // a bare www. host is a link too; the scheme is implied
  html = html.replace(/(^|[\s(])(www\.[^\s<)]+)/g, (m, pre, url) => {
    const tail = (url.match(/[.,;:!?]+$/) || [""])[0];
    const clean = tail ? url.slice(0, -tail.length) : url;
    return `${pre}<a href="https://${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${tail}`;
  });
  return html;
}

function chipHtml(action, urn, as, raw) {
  const asAttr = as ? ` data-as="${as}"` : "";
  const frag = as ? "#" + as : "";
  return `<a href="#" class="urnref" data-action="${action}" data-urn="${urn}"${asAttr} data-raw="${raw}">` +
    `<span class="act">${action}</span> <span class="u">${urn}${frag}</span></a>`;
}

function renderBody(text) {
  const { out, codes } = protectCode(text);
  const html = window.mdToHtml(out, { chip: chipHtml });
  return restoreCode(html, codes);
}

// ------------------------------------------------------------------ references
function insertText(text) {
  if (!text) return;
  if (!editorOpen) startNew();               // insert into a fresh note when none is open
  setMode("edit");
  ui.objectview.hidden = true;
  setView("editor");
  const ta = ui.body;
  const block = (ta.value.trim() ? "\n\n" : "") + text.trim() + "\n";
  // at the caret when the caret is in the note; at the end otherwise
  const at = document.activeElement === ta && typeof ta.selectionStart === "number"
    ? ta.selectionStart
    : ta.value.length;
  ta.value = ta.value.slice(0, at) + block + ta.value.slice(at);
  ta.dispatchEvent(new Event("input"));
  ta.focus();
  ta.selectionStart = ta.selectionEnd = at + block.length;
  say("inserted — not saved yet", "");
}

async function showObject() {
  if (!browsing) return;
  const data = browsing;
  ui.objLabel.textContent = data.as && data.as !== "text" ? `Object · ${data.as}` : "Object";
  ui.objTitle.textContent = (data.text.split("\n")[0] || data.urn).slice(0, 120);
  ui.objId.textContent = data.urn;
  ui.objMeta.textContent = `${data.type || "Object"} · v${data.version} · rendered by ${data.rendered_by}`;
  ui.objBody.innerHTML = await renderNote(data.text || "");
  ui.objectview.hidden = false;          // the page has to be on screen to be seen
  setView("object");
}

async function browseTo(urn, as) {
  try {
    // A note opens as a note — the same pane the list opens, with the same editor.
    const obj = await api("GET", `/objects/${refPath(urn)}`);
    if (obj["@type"] === "Note") {
      await open(urn);
      return;
    }
    // Anything else has only the form it has: shown, not edited, not saved.
    const query = as ? "?as=" + encodeURIComponent(as) : "";
    const data = await api("GET", `/objects/${refPath(urn)}/render${query}`);
    browsing = { urn, as: data.as, text: data.text || "", type: data["@type"],
                 version: data.version, rendered_by: data.rendered_by };
    await showObject();
  } catch (err) {
    say(`cannot open ${urn} — ${err.message}`, "bad");
  }
}

async function readReference(urn, as) {
  const query = as ? "?as=" + encodeURIComponent(as) : "";
  return api("GET", `/objects/${refPath(urn)}/render${query}`);
}

async function openPopup(urn, as) {
  ui.popup.hidden = false;
  ui.popupType.textContent = "Object";
  ui.popupTitle.textContent = urn.split(":").pop();
  ui.popupId.textContent = urn + (as ? "#" + as : "");
  ui.popupBody.innerHTML = "<p class=\"muted\">reading…</p>";
  try {
    const data = await readReference(urn, as);
    const first = String(data.text || "").split("\n")[0];
    ui.popupType.textContent = `${data["@type"] || "Object"} · ${data.rendered_by}`;
    ui.popupTitle.textContent = (first || urn).slice(0, 90);
    ui.popupBody.innerHTML = await renderNote(data.text || "");
  } catch (err) {
    ui.popupBody.innerHTML = `<p class="live-bad">cannot read it — ${err.message}</p>`;
  }
}

function closePopup() {
  ui.popup.hidden = true;
}

function onReferenceClick(e) {
  const ref = e.target.closest && e.target.closest(".urnref");
  if (!ref) return;
  e.preventDefault();
  if (ref.dataset.action === "popup") openPopup(ref.dataset.urn, ref.dataset.as || null);
  else browseTo(ref.dataset.urn, ref.dataset.as || null);
}

ui.popupClose.addEventListener("click", closePopup);
ui.popup.addEventListener("click", (e) => {
  if (e.target === ui.popup) closePopup();
});

ui.preview.addEventListener("click", onReferenceClick);
ui.objBody.addEventListener("click", onReferenceClick);

ui.objBack.addEventListener("click", () => {
  ui.objectview.hidden = true;
  setView(editorOpen ? "editor" : "list");
});

// An `insert.` directive runs when the note is rendered: the object is read then,
// so a note can carry today's value instead of the value of the day it was written.
const LIVE = /@@LIVE(\d+)@@/g;

// The value takes the directive's place in the sentence. The urn is a thing you
// see while writing, not while reading.
function inlineValue(data) {
  if (data === null) return `<span class="live-bad">— cannot read it —</span>`;
  const flat = String(data.text || "").replace(/\s*\n+\s*/g, " ").trim();
  return `<span class="live-value">${linkifyInline(flat)}</span>`;
}

async function renderNote(text) {
  const { out: textWithoutCode, codes } = protectCode(text);
  const slots = [];
  const marked = textWithoutCode.replace(
    /\binsert\.((?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+|urn:[A-Za-z0-9:_-]+)(#[A-Za-z0-9_-]+)?/g,
    (m, urn, frag) => {
      slots.push({ urn, as: frag ? frag.slice(1) : "" });
      return `@@LIVE${slots.length - 1}@@`;
    });
  let html = renderBody(marked);
  if (!slots.length) return html;

  const results = await Promise.all(slots.map(async (slot) => {
    try {
      return await readReference(slot.urn, slot.as);
    } catch (err) {
      return null;
    }
  }));
  for (let i = 0; i < slots.length; i++) {
    html = html.replace(`@@LIVE${i}@@`, inlineValue(results[i]));
  }
  return restoreCode(html, codes);
}

async function setMode(mode) {
  const read = mode === "read";
  ui.preview.hidden = !read;
  ui.body.hidden = read;
  ui.mode.textContent = read ? "edit" : "read";
  if (read) {
    ui.preview.innerHTML = "<p class=\"muted\">reading…</p>";
    ui.preview.innerHTML = await renderNote(ui.body.value);
  }
}

ui.mode.onclick = () => setMode(ui.body.hidden ? "edit" : "read");

function isNarrow() {
  return window.matchMedia("(max-width: 760px)").matches;
}

ui.back.onclick = () => {
  if (dirty && !confirm("Discard the unsaved changes?")) return;
  dirty = false;
  ui.editor.hidden = true;
  ui.placeholder.hidden = false;
  current = null;
  editorOpen = false;
  setView("list");
  render();
};
function setSetup(open) {
  ui.fields.classList.toggle("open", open);
  ui.settings.setAttribute("aria-expanded", String(open));
}
ui.settings.onclick = (e) => {
  e.stopPropagation();
  setSetup(!ui.fields.classList.contains("open"));
};
document.addEventListener("click", (e) => {
  if (!ui.fields.classList.contains("open")) return;
  if (ui.fields.contains(e.target) || ui.settings.contains(e.target)) return;
  setSetup(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!ui.popup.hidden) closePopup();
  else setSetup(false);
});

ui.help.onclick = openHelp;
ui.new.onclick = startNew;
ui.reload.onclick = load;
// a picture: the bytes go to the space, and only a short reference goes in the note
ui.image.addEventListener("click", () => ui.imagefile.click());

ui.imagefile.addEventListener("change", async () => {
  const file = ui.imagefile.files && ui.imagefile.files[0];
  if (!file) return;
  say("uploading " + file.name + " — " + Math.round(file.size / 1024) + " kB");
  try {
    const res = await fetch(CFG.server + "/media", {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream",
                 "X-Filename": file.name },
      body: file,
      credentials: "same-origin",
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) throw new Error(data.msg || ("HTTP " + res.status));
    const snippet = "![" + file.name.replace(/\.[a-z0-9]+$/i, "") + "](" + data.url + ")";
    const box = ui.body;
    const at = box.selectionStart || box.value.length;
    box.value = box.value.slice(0, at) + (at ? "\n\n" : "") + snippet + "\n" + box.value.slice(at);
    dirty = true;
    say("picture added · " + Math.round(data.bytes / 1024) + " kB · press save");
  } catch (err) {
    say("upload failed — " + err.message, "bad");
  } finally {
    ui.imagefile.value = "";
  }
});

ui.save.onclick = save;
ui.del.onclick = remove;
ui.filter.oninput = render;
ui.taginput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === ",") {
    e.preventDefault();
    addTagFromInput();
  } else if (e.key === "Backspace" && !ui.taginput.value && currentTags.length) {
    currentTags = currentTags.slice(0, -1);     // backspace on an empty field removes the last tag
    renderTags();
    dirty = true;
  }
});
ui.taginput.addEventListener("blur", addTagFromInput);
ui.title.oninput = ui.body.oninput = () => {
  dirty = true;
  ui.meta.textContent = current ? `v${current.version} · unsaved changes` : "new note — unsaved";
};
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "s") {
    e.preventDefault();
    save();
  }
});
window.addEventListener("beforeunload", (e) => {
  if (dirty) e.preventDefault();
});

setView("list");
load();
