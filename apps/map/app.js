// Map — topics as a graph. Positions are data: a topic carries x and y, so the shape
// of the map persists and every reader sees the same arrangement.
const SVG_NS = "http://www.w3.org/2000/svg";
const NODE_W = 190, NODE_H = 46, GAP_X = 44, GAP_Y = 66;

const el = (id) => document.getElementById(id);
const ui = {
  state: el("state"), rootpick: el("rootpick"), canvas: el("canvas"), world: el("world"),
  links: el("links"), nodes: el("nodes"), fit: el("fit"), tidy: el("tidy"), newroot: el("newroot"),
  panel: el("panel"), title: el("title"), note: el("note"), body: el("body"), bodyrender: el("bodyrender"), togglebody: el("togglebody"), notemeta: el("notemeta"),
  parents: el("parents"), children: el("children"), childname: el("childname"),
  addchild: el("addchild"), addparent: el("addparent"), save: el("save"), del: el("del"), meta: el("meta"),
  close: el("close"),
};

let topics = [];
let byId = {};
let selected = null;
let rootFilter = null;      // a slug, or null for the whole space
let view = { x: 0, y: 0, k: 1 };

const say = (text) => { ui.state.textContent = text; };

// The Quickstart runs the server in "dev" authentication: reads are open, writes carry
// the development key. This is the server's own documented default, and the server is
// bound to localhost. Set DEV_KEY to "" if your server runs without authentication.
const DEV_KEY = "dev-key-123";

// Which entity type is drawn. The starter space uses Notes, so that the same entities
// appear here and in the Notes application: /map/?type=Note
const TYPE = new URLSearchParams(location.search).get("type") || "Topic";

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    // The key goes on reads as well: the map asks for the full view (positions and
    // relationships live in fields the public view still returns, but `full=1` itself
    // requires the write credential).
    headers: Object.assign({ "Content-Type": "application/ld+json" },
                           DEV_KEY ? { "X-API-Key": DEV_KEY } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  if (res.status === 401) { location.href = "/login?next=/map/"; throw new Error("signed out"); }
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const err = new Error(data.msg || data.detail || ("HTTP " + res.status));
    err.status = res.status;
    throw err;
  }
  return data;
}

function slugify(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 60) || "topic";
}

function rootTopics() {
  const roots = topics.filter((t) => parentsOf(t).length === 0);
  return roots.sort((a, b) => orderOf(a) - orderOf(b) ||
    String(a.title || a["@id"]).localeCompare(String(b.title || b["@id"])));
}

function populateRoots() {
  const keep = rootFilter;
  ui.rootpick.innerHTML = "";
  const all = document.createElement("option");
  all.value = "";
  all.textContent = `all roots · ${topics.length}`;
  ui.rootpick.appendChild(all);
  for (const r of rootTopics()) {
    const opt = document.createElement("option");
    opt.value = r["@id"];
    opt.textContent = r.title || r["@id"];
    ui.rootpick.appendChild(opt);
  }
  ui.rootpick.value = keep && byId[keep] ? keep : "";
  rootFilter = ui.rootpick.value || null;
}

const orderOf = (t) => (typeof t.order === "number" ? t.order : 999);
const parentsOf = (t) => (t.parents || []).filter((id) => byId[id]);
const childrenOf = (t) => (t.children || []).filter((id) => byId[id]);

// ------------------------------------------------------------------ loading
async function load() {
  const graph = await api("GET", "/objects?type=" + encodeURIComponent(TYPE) + "&full=1");
  topics = graph["@graph"] || [];
  byId = {};
  for (const t of topics) byId[t["@id"]] = t;

  const missing = topics.filter((t) => typeof t.x !== "number" || typeof t.y !== "number");
  if (missing.length) {
    layout();
    for (const t of missing) await saveTopic(t, { quiet: true });
  }
  populateRoots();
  render();
  initialView();
}

// ------------------------------------------------------------------- layout
function layout() {
  const depth = new Map();
  const roots = topics.filter((t) => parentsOf(t).length === 0).sort((a, b) => orderOf(a) - orderOf(b));
  const queue = [];
  for (const r of roots) { depth.set(r["@id"], 0); queue.push([r, 0]); }
  while (queue.length) {
    const [node, d] = queue.shift();
    for (const id of childrenOf(node)) {
      const child = byId[id];
      if (!child) continue;
      const seen = depth.has(id) ? depth.get(id) : -1;
      if (seen < d + 1) { depth.set(id, d + 1); queue.push([child, d + 1]); }
    }
  }
  for (const t of topics) if (!depth.has(t["@id"])) depth.set(t["@id"], 1);

  const levels = new Map();
  for (const t of topics) {
    const d = depth.get(t["@id"]);
    if (!levels.has(d)) levels.set(d, []);
    levels.get(d).push(t);
  }
  for (const [d, row] of levels) {
    row.sort((a, b) => orderOf(a) - orderOf(b) || String(a["@id"]).localeCompare(String(b["@id"])));
    const width = (row.length - 1) * (NODE_W + GAP_X);
    row.forEach((t, i) => {
      t.x = i * (NODE_W + GAP_X) - width / 2;
      t.y = d * (NODE_H + GAP_Y);
    });
  }
}

// ------------------------------------------------------------------ drawing
function nodeCentre(t) { return { x: t.x + NODE_W / 2, y: t.y + NODE_H / 2 }; }

const isCollapsed = (t) => t.collapsed === true;

// which topics are reached from a root; with respectFold false the fold is ignored,
// so a topic orphaned by a fold is told apart from one orphaned in the graph itself
function reach(roots, respectFold) {
  const seen = {};
  const stack = roots.slice();
  for (const r of roots) seen[r["@id"]] = true;
  while (stack.length) {
    const node = stack.pop();
    if (respectFold && isCollapsed(node)) continue;
    for (const id of childrenOf(node)) {
      if (seen[id]) continue;
      seen[id] = true;
      const child = byId[id];
      if (child) stack.push(child);
    }
  }
  return seen;
}

function visibleIds() {
  const picked = rootFilter && byId[rootFilter] ? byId[rootFilter] : null;
  const start = picked ? [picked] : (rootTopics().length ? rootTopics() : topics);
  const visible = reach(start, true);
  if (!picked) {
    // a cycle with no root would never be reached; keep such topics on screen rather
    // than letting them vanish — but never when a single tree has been chosen
    const everywhere = reach(start, false);
    for (const t of topics) if (!everywhere[t["@id"]]) visible[t["@id"]] = true;
  }
  return visible;
}

function render() {
  ui.links.innerHTML = "";
  ui.nodes.innerHTML = "";
  const visible = visibleIds();

  const parentCount = {};
  for (const t of topics) for (const id of childrenOf(t)) {
    parentCount[id] = (parentCount[id] || 0) + 1;
  }

  for (const t of topics) {
    if (!visible[t["@id"]]) continue;
    for (const id of childrenOf(t)) {
      const c = byId[id];
      if (!c || !visible[id]) continue;
      const a = { x: t.x + NODE_W / 2, y: t.y + NODE_H };
      const b = { x: c.x + NODE_W / 2, y: c.y };
      const mid = (a.y + b.y) / 2;
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("class", "link" + (selected && (selected["@id"] === id || selected["@id"] === t["@id"]) ? " hot" : ""));
      path.setAttribute("d", `M ${a.x} ${a.y} C ${a.x} ${mid}, ${b.x} ${mid}, ${b.x} ${b.y}`);
      path.dataset.from = t["@id"];
      path.dataset.to = id;
      ui.links.appendChild(path);
    }
  }

  for (const t of topics) {
    if (!visible[t["@id"]]) continue;
    const g = document.createElementNS(SVG_NS, "g");
    g.setAttribute("class", "node" + (parentsOf(t).length === 0 ? " root" : "") +
      ((parentCount[t["@id"]] || 0) > 1 ? " shared" : "") +
      (selected && selected["@id"] === t["@id"] ? " sel" : ""));
    g.dataset.id = t["@id"];
    g.setAttribute("transform", `translate(${t.x} ${t.y})`);

    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("width", NODE_W);
    rect.setAttribute("height", NODE_H);
    rect.setAttribute("rx", 9);
    g.appendChild(rect);

    const label = String(t.title || t["@id"]);
    const text = document.createElementNS(SVG_NS, "text");
    text.setAttribute("x", 12);
    text.setAttribute("y", NODE_H / 2);
    text.textContent = label.length > 26 ? label.slice(0, 25) + "…" : label;
    g.appendChild(text);

    const kids = childrenOf(t).length;
    if (kids) {
      const collapsed = isCollapsed(t);
      const toggle = document.createElementNS(SVG_NS, "g");
      toggle.setAttribute("class", "toggle" + (collapsed ? " closed" : ""));
      toggle.setAttribute("transform", `translate(${NODE_W - 16} ${NODE_H / 2})`);
      const disc = document.createElementNS(SVG_NS, "circle");
      disc.setAttribute("r", 11);
      toggle.appendChild(disc);
      const glyph = document.createElementNS(SVG_NS, "text");
      glyph.setAttribute("text-anchor", "middle");
      glyph.setAttribute("y", 4);
      glyph.textContent = collapsed ? "+" : "−";
      toggle.appendChild(glyph);
      const label = document.createElementNS(SVG_NS, "title");
      label.textContent = collapsed ? `show ${kids} hidden` : `hide ${kids} below`;
      toggle.appendChild(label);
      toggle.addEventListener("pointerdown", (event) => event.stopPropagation());
      toggle.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleCollapse(t);
      });
      g.appendChild(toggle);
      if (collapsed) {
        // count what the fold actually hides, which is rarely just the children
        let below = 0;
        const reachable = reach([t], false);
        for (const id in reachable) if (id !== t["@id"] && !visible[id]) below++;
        const hidden = document.createElementNS(SVG_NS, "text");
        hidden.setAttribute("class", "count");
        hidden.setAttribute("x", NODE_W - 34);
        hidden.setAttribute("y", NODE_H / 2);
        hidden.setAttribute("text-anchor", "end");
        hidden.textContent = below + " hidden";
        g.appendChild(hidden);
      }
    }

    g.addEventListener("pointerdown", startDrag);
    ui.nodes.appendChild(g);
  }

  const shown = Object.keys(visible).length;
  const links = topics.reduce((n, t) => n + childrenOf(t).filter((c) => visible[t["@id"]] && visible[c]).length, 0);
  const noun = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const scope = rootFilter && byId[rootFilter] ? (byId[rootFilter].title || "tree") + " · " : "";
  say(shown === topics.length
    ? `${noun(topics.length, "topic")} · ${noun(links, "link")}`
    : `${scope}${shown} of ${topics.length} topics · ${noun(links, "link")}`);
}

// ------------------------------------------------------------------ viewport
function applyView() {
  ui.world.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`);
}

function fit() {
  if (!topics.length) return;
  // what is folded is not on screen, so it must not stretch the bounding box either
  const visible = visibleIds();
  const shown = topics.filter((t) => visible[t["@id"]]);
  const xs = shown.map((t) => t.x), ys = shown.map((t) => t.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs) + NODE_W;
  const minY = Math.min(...ys), maxY = Math.max(...ys) + NODE_H;
  const box = ui.canvas.getBoundingClientRect();
  const pad = 24;
  const k = Math.min((box.width - pad * 2) / (maxX - minX), (box.height - pad * 2) / (maxY - minY), 1.2);
  view.k = Math.max(0.45, k);
  view.x = box.width / 2 - ((minX + maxX) / 2) * view.k;
  view.y = box.height / 2 - ((minY + maxY) / 2) * view.k;
  applyView();
}

// first sight of the map: legible around the root, rather than everything shrunk
function initialView() {
  const xs = topics.map((t) => t.x), ys = topics.map((t) => t.y);
  const width = Math.max(...xs) + NODE_W - Math.min(...xs);
  const box = ui.canvas.getBoundingClientRect();
  if (width * 1 > box.width - 48) { focus(rootTopic(), 0.55); } else { fit(); }
}

function rootTopic() {
  const roots = topics.filter((t) => parentsOf(t).length === 0);
  return roots.sort((a, b) => orderOf(a) - orderOf(b))[0] || topics[0];
}

function focus(t, k) {
  if (!t) return;
  const box = ui.canvas.getBoundingClientRect();
  view.k = k || 1;
  view.x = box.width / 2 - (t.x + NODE_W / 2) * view.k;
  view.y = box.height * 0.35 - (t.y + NODE_H / 2) * view.k;
  applyView();
}

// --------------------------------------------------------------------- drag
let drag = null;

function startDrag(event) {
  const g = event.currentTarget;
  const t = byId[g.dataset.id];
  if (!t) return;
  drag = { t, g, startX: event.clientX, startY: event.clientY, x0: t.x, y0: t.y,
           moved: false, followers: [] };
  // a folded topic carries its hidden branch with it; an open one moves alone, so its
  // children stay where they were put
  if (isCollapsed(t)) {
    const below = reach([t], false);
    const shown = visibleIds();
    for (const id in below) {
      if (id === t["@id"] || shown[id]) continue;
      const node = byId[id];
      if (node) drag.followers.push({ node, x0: node.x, y0: node.y });
    }
  }
  try { g.setPointerCapture(event.pointerId); } catch (err) { /* synthetic or stale pointer */ }
  g.addEventListener("pointermove", onDrag);
  g.addEventListener("pointerup", endDrag);
  g.addEventListener("pointercancel", endDrag);
}

function onDrag(event) {
  if (!drag) return;
  const dx = (event.clientX - drag.startX) / view.k;
  const dy = (event.clientY - drag.startY) / view.k;
  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;
  drag.t.x = Math.round(drag.x0 + dx);
  drag.t.y = Math.round(drag.y0 + dy);
  drag.g.setAttribute("transform", `translate(${drag.t.x} ${drag.t.y})`);
  for (const f of drag.followers) {
    f.node.x = Math.round(f.x0 + dx);
    f.node.y = Math.round(f.y0 + dy);
  }
  redrawLinksFor(drag.t["@id"]);
}

function redrawLinksFor(id) {
  for (const path of ui.links.querySelectorAll("path")) {
    const from = byId[path.dataset.from], to = byId[path.dataset.to];
    if (!from || !to) continue;
    if (path.dataset.from !== id && path.dataset.to !== id) continue;
    const a = { x: from.x + NODE_W / 2, y: from.y + NODE_H };
    const b = { x: to.x + NODE_W / 2, y: to.y };
    const mid = (a.y + b.y) / 2;
    path.setAttribute("d", `M ${a.x} ${a.y} C ${a.x} ${mid}, ${b.x} ${mid}, ${b.x} ${b.y}`);
  }
}

async function endDrag() {
  if (!drag) return;
  const { t, g, moved, followers } = drag;
  g.removeEventListener("pointermove", onDrag);
  g.removeEventListener("pointerup", endDrag);
  g.removeEventListener("pointercancel", endDrag);
  drag = null;
  if (moved) {
    await saveTopic(t, { quiet: true });
    for (const f of followers) await saveTopic(f.node, { quiet: true });
  } else {
    openPanel(t);
  }
}

// ------------------------------------------------------------------- canvas
// --- gestures: one pointer pans, two pinch --------------------------------
// A phone has no wheel, so zoom has to come from two fingers. The pointer stream is
// tracked here rather than per pointerdown, because a pinch begins when the second
// finger lands — after the first has already started a pan.
const pointers = new Map();
let pan = null;
let pinch = null;

function pair() {
  const [a, b] = [...pointers.values()];
  return {
    dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  };
}

function cancelDrag() {
  if (!drag) return;
  drag.t.x = drag.x0;
  drag.t.y = drag.y0;
  for (const f of drag.followers) { f.node.x = f.x0; f.node.y = f.y0; }
  drag.g.removeEventListener("pointermove", onDrag);
  drag.g.removeEventListener("pointerup", endDrag);
  drag.g.removeEventListener("pointercancel", endDrag);
  drag = null;
  render();
}

ui.canvas.addEventListener("pointerdown", (event) => {
  const onNode = !!event.target.closest(".node");
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pointers.size === 2) {
    // a second finger means a pinch, wherever it landed — even on a box, where the
    // first finger had already started moving that topic
    cancelDrag();
    const p = pair();
    pan = null;
    pinch = { dist: p.dist, k: view.k, mid: p.mid, vx: view.x, vy: view.y };
    ui.canvas.classList.remove("grabbing");
    return;
  }
  if (onNode) return;                 // the node's own drag handler is running
  if (pointers.size === 1) {
    pan = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
    pinch = null;
    ui.canvas.classList.add("grabbing");
  }
});

ui.canvas.addEventListener("pointermove", (event) => {
  if (!pointers.has(event.pointerId)) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pinch && pointers.size >= 2) {
    const p = pair();
    const k = Math.min(2.5, Math.max(0.2, pinch.k * (p.dist / pinch.dist)));
    // the point between the fingers stays put, and travels with them
    view.x = p.mid.x - (pinch.mid.x - pinch.vx) * (k / pinch.k);
    view.y = p.mid.y - (pinch.mid.y - pinch.vy) * (k / pinch.k);
    view.k = k;
    applyView();
    return;
  }
  if (pan && pointers.size === 1) {
    view.x = pan.vx + (event.clientX - pan.x);
    view.y = pan.vy + (event.clientY - pan.y);
    applyView();
  }
});

function endPointer(event) {
  pointers.delete(event.pointerId);
  if (pointers.size < 2) pinch = null;
  if (pointers.size === 0) {
    pan = null;
    ui.canvas.classList.remove("grabbing");
  } else if (pointers.size === 1) {
    const [only] = [...pointers.values()];
    pan = { x: only.x, y: only.y, vx: view.x, vy: view.y };
  }
}
ui.canvas.addEventListener("pointerup", endPointer);
ui.canvas.addEventListener("pointercancel", endPointer);
ui.canvas.addEventListener("pointerleave", endPointer);

// double tap on the background zooms in, which is the other thing a thumb expects
let lastTap = { at: 0, x: 0, y: 0 };
ui.canvas.addEventListener("pointerup", (event) => {
  if (event.target.closest(".node")) return;
  if (event.pointerType === "mouse") return;
  const now = Date.now();
  const near = Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 30;
  if (now - lastTap.at < 320 && near) {
    zoomAt(event.clientX, event.clientY, view.k * 1.6);
    lastTap = { at: 0, x: 0, y: 0 };
  } else {
    lastTap = { at: now, x: event.clientX, y: event.clientY };
  }
});

function zoomAt(cx, cy, k) {
  const box = ui.canvas.getBoundingClientRect();
  const px = cx - box.left, py = cy - box.top;
  const next = Math.min(2.5, Math.max(0.2, k));
  view.x = px - (px - view.x) * (next / view.k);
  view.y = py - (py - view.y) * (next / view.k);
  view.k = next;
  applyView();
}

ui.canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const box = ui.canvas.getBoundingClientRect();
  const px = event.clientX - box.left, py = event.clientY - box.top;
  const factor = Math.exp(-event.deltaY * 0.0015);
  const k = Math.min(2.5, Math.max(0.2, view.k * factor));
  view.x = px - (px - view.x) * (k / view.k);
  view.y = py - (py - view.y) * (k / view.k);
  view.k = k;
  applyView();
}, { passive: false });

ui.rootpick.addEventListener("change", () => {
  rootFilter = ui.rootpick.value || null;
  selected = null;
  ui.panel.hidden = true;
  render();
  fit();
});

ui.fit.addEventListener("click", fit);

ui.tidy.addEventListener("click", async () => {
  if (!confirm("Lay the whole map out again? Positions you have dragged will be replaced.")) return;
  layout();
  for (const t of topics) await saveTopic(t, { quiet: true });
  render();
  fit();
});

// -------------------------------------------------------------------- panel
function chips(container, ids, onRemove) {
  container.innerHTML = "";
  ids.forEach((id) => {
    const t = byId[id];
    const chip = document.createElement("span");
    chip.className = "chip";
    const label = document.createElement("span");
    label.textContent = t ? (t.title || id) : id + " (missing)";
    chip.appendChild(label);
    const x = document.createElement("button");
    x.type = "button";
    x.textContent = "×";
    x.title = "unlink";
    x.onclick = () => onRemove(id);
    chip.appendChild(x);
    container.appendChild(chip);
  });
  if (!ids.length) {
    const none = document.createElement("span");
    none.className = "label";
    none.textContent = "none";
    container.appendChild(none);
  }
}

let panelBase = { title: "", note: "", body: "" };

function panelIsDirty() {
  return ui.title.value !== panelBase.title || ui.note.value !== panelBase.note ||
         ui.body.value !== panelBase.body;
}

// The note is an object of its own, in the notes app, tagged with the map, the branch
// it belongs to and the topic itself. One note per topic, at a predictable slug.
function noteSlug(t) {
  return "notes/map-" + String(t["@id"]).split("/").pop();
}

function rootName(t) {
  let node = t;
  const seen = {};
  while (parentsOf(node).length && !seen[node["@id"]]) {
    seen[node["@id"]] = true;
    node = byId[parentsOf(node)[0]];
    if (!node) break;
  }
  return String(node.title || node["@id"] || "");
}

function noteTags(t) {
  return ["map", slugify(rootName(t)), slugify(t.title || t["@id"])];
}

// a note written in Markdown is shown as prose; the textarea is one tap away, and
// saving returns to the reading view
function noteIsMarkdown(t) {
  return (t.noteFormat || "markdown") !== "text";
}

function showPreview(t) {
  const source = ui.body.value || "";
  if (!source.trim() || !window.mdToHtml || !noteIsMarkdown(t)) {
    ui.bodyrender.hidden = true;
    ui.body.hidden = false;
    ui.togglebody.textContent = "preview";
    return false;
  }
  ui.bodyrender.innerHTML = window.mdToHtml(source);
  ui.bodyrender.hidden = false;
  ui.body.hidden = true;
  ui.togglebody.textContent = "edit";
  return true;
}

function showEditor() {
  ui.bodyrender.hidden = true;
  ui.body.hidden = false;
  ui.togglebody.textContent = "preview";
  ui.body.focus();
}

ui.togglebody.addEventListener("click", () => {
  if (ui.body.hidden) showEditor();
  else showPreview(selected);
});

async function loadNote(t) {
  const slug = (t.noteRef || noteSlug(t));
  try {
    const note = await api("GET", "/objects/" + slug + "?full=1");
    ui.body.value = note.body || "";
    // the note arrives after the panel opened, so the baseline has to move with it —
    // otherwise every topic that has a note looks edited the moment it is opened
    panelBase.body = ui.body.value;
    t.noteFormat = note.format || "markdown";
    ui.notemeta.textContent = slug + " · " + (note.tags || []).join(" · ") +
                              " · " + (note.format || "markdown");
    showPreview(t);
  } catch (err) {
    ui.body.value = "";
    panelBase.body = "";
    showEditor();
    if (err.status === 404 && t.noteRef) {
      // the topic remembers a note that is no longer in the space: it was deleted from
      // the notes app, and saying "no note yet" would hide that
      ui.notemeta.textContent = slug + " was deleted — saving writes a new one";
    } else {
      ui.notemeta.textContent = "no note yet — saving will create " + slug;
    }
  }
}

async function saveNote(t) {
  const slug = noteSlug(t);
  const tags = noteTags(t);
  let existing = null;
  try { existing = await api("GET", "/objects/" + slug + "?full=1"); } catch (err) { existing = null; }
  const note = existing || {
    "@context": "https://sodea.org/context/1",
    "@id": slug, "@type": "Note", "slug": slug,
    "created": new Date().toISOString().slice(0, 19),
    "format": "markdown",
    "_private": { hooks: { "to_text": { "$ref": "hooks/note#to_text" },
                           "to_short": { "$ref": "hooks/note#to_short" } } },
  };
  note.title = t.title || t["@id"];
  note.body = ui.body.value;
  note.tags = tags;
  note.updated = new Date().toISOString().slice(0, 19);
  note.source = { of: "map topic", topic: t["@id"] };
  const stored = await api("PUT", "/objects/" + slug, note);
  t.noteRef = slug;
  await saveTopic(t, { quiet: true });
  ui.notemeta.textContent = slug + " · " + (stored.tags || tags).join(" · ");
  return slug;
}

function openPanel(t) {
  selected = t;
  panelBase = { title: t.title || "", note: t.note || "", body: "" };
  ui.body.value = "";
  ui.notemeta.textContent = "";
  loadNote(t);
  ui.panel.hidden = false;
  ui.title.value = t.title || "";
  ui.note.value = t.note || "";
  ui.childname.value = "";
  ui.meta.textContent = "v" + (t.version || "?") + " · " + t["@id"];
  chips(ui.parents, t.parents || [], (id) => unlink(t["@id"], id));
  chips(ui.children, t.children || [], (id) => unlink(id, t["@id"]));
  render();
}

function closePanel() {
  if (panelIsDirty() && !confirm("Discard the changes to this topic?")) return;
  selected = null;
  ui.panel.hidden = true;
  render();
}
ui.close.addEventListener("click", closePanel);

// swipe the handle down to dismiss the panel. The handle alone takes the gesture —
// on the sheet itself a downward drag is a scroll, and the browser cancels the pointer
(() => {
  const handle = document.querySelector(".grab");
  const sheet = document.querySelector(".sheet");
  let start = null;
  handle.addEventListener("pointerdown", (event) => {
    start = { y: event.clientY, id: event.pointerId };
    try { handle.setPointerCapture(event.pointerId); } catch (err) { /* synthetic */ }
  });
  handle.addEventListener("pointermove", (event) => {
    if (!start || event.pointerId !== start.id) return;
    const dy = Math.max(0, event.clientY - start.y);
    if (dy > 6) sheet.style.transform = `translateY(${Math.min(dy, 180)}px)`;
  });
  const finish = (event) => {
    if (!start || event.pointerId !== start.id) return;
    const dy = event.clientY - start.y;
    start = null;
    sheet.style.transform = "";
    if (dy > 70) closePanel();
  };
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
})();

// Escape closes the panel, and asks first if there is something unsaved — the same
// bargain the notes app makes, so the two behave alike under the thumb
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || ui.panel.hidden) return;
  event.preventDefault();
  closePanel();
});
ui.panel.addEventListener("click", (event) => { if (event.target === ui.panel) closePanel(); });

async function toggleCollapse(t) {
  t.collapsed = !isCollapsed(t);
  if (!t.collapsed) delete t.collapsed;
  render();
  try {
    await saveTopic(t, { quiet: true });
  } catch (err) {
    say("could not save the fold — " + err.message);
  }
}

async function saveTopic(t, { quiet } = {}) {
  const stored = await api("PUT", "/objects/" + t["@id"], t);
  byId[t["@id"]] = Object.assign(t, stored);
  if (!quiet) { ui.meta.textContent = "v" + stored.version + " · saved"; render(); }
  return stored;
}

ui.save.addEventListener("click", async () => {
  if (!selected) return;
  selected.title = ui.title.value.trim();
  selected.note = ui.note.value.trim();
  try {
    await saveTopic(selected, { quiet: true });
    const slug = await saveNote(selected);
    panelBase = { title: selected.title || "", note: selected.note || "",
                  body: ui.body.value };
    showPreview(selected);
    say("saved · note " + slug.split("/").pop());
  } catch (err) {
    say("save failed — " + err.message);
  }
});

async function unlink(childId, parentId) {
  const child = byId[childId], parent = byId[parentId];
  if (!child || !parent) return;
  child.parents = (child.parents || []).filter((id) => id !== parentId);
  parent.children = (parent.children || []).filter((id) => id !== childId);
  await saveTopic(child, { quiet: true });
  await saveTopic(parent, { quiet: true });
  openPanel(selected);
}

// one field, two relations.
//
// A name that matches an existing topic links that topic rather than making a second
// one with a suffix: re-attaching a branch after unlinking it is the common case, and
// a "-2" nobody asked for is how a map grows ghosts.
function findTopic(name) {
  const slug = "topics/" + slugify(name);
  if (byId[slug]) return byId[slug];
  const lower = name.trim().toLowerCase();
  return topics.find((t) => String(t.title || "").trim().toLowerCase() === lower) || null;
}

// would linking `parent` above `child` close a loop?
function wouldCycle(parent, child) {
  const seen = {};
  const stack = [child];
  while (stack.length) {
    const node = stack.pop();
    if (!node || seen[node["@id"]]) continue;
    seen[node["@id"]] = true;
    if (node["@id"] === parent["@id"]) return true;
    for (const id of childrenOf(node)) stack.push(byId[id]);
  }
  return false;
}

async function link(parent, child) {
  parent.children = (parent.children || []).concat(
    (parent.children || []).includes(child["@id"]) ? [] : [child["@id"]]);
  child.parents = (child.parents || []).concat(
    (child.parents || []).includes(parent["@id"]) ? [] : [parent["@id"]]);
  await saveTopic(parent, { quiet: true });
  await saveTopic(child, { quiet: true });
}

async function addRelated(relation) {
  if (!selected) return;
  const name = ui.childname.value.trim();
  if (!name) return;
  const asChild = relation === "child";
  const existing = findTopic(name);

  if (existing && existing["@id"] === selected["@id"]) {
    say("a topic cannot be its own parent");
    return;
  }

  if (existing) {
    const parent = asChild ? selected : existing;
    const child = asChild ? existing : selected;
    if (wouldCycle(parent, child)) {
      say(`that would make a loop — ${child.title} is above ${parent.title}`);
      return;
    }
    const already = (parent.children || []).includes(child["@id"]) ||
                    (child.parents || []).includes(parent["@id"]);
    await link(parent, child);
    ui.childname.value = "";
    render();
    openPanel(selected);
    say(already ? "already linked" : `linked existing ${existing["@id"]}`);
    return;
  }

  // nothing by that name: make the topic, with both sides of the link
  let slug = "topics/" + slugify(name);
  let n = 2;
  while (byId[slug]) slug = "topics/" + slugify(name) + "-" + n++;

  const related = {
    "@context": "https://sodea.org/context/1",
    "@id": slug, "@type": "Topic", "slug": slug,
    "title": name, "note": "",
    "parents": asChild ? [selected["@id"]] : [],
    "children": asChild ? [] : [selected["@id"]],
    "order": ((asChild ? (selected.children || []).length : (selected.parents || []).length) + 1) * 10,
    "tags": ["mindmap"],
    "installed": new Date().toISOString().slice(0, 10),
    "_private": { hooks: {
      "to_text": { "$ref": "hooks/topic#to_text" },
      "to_short": { "$ref": "hooks/topic#to_short" },
      "tree": { "$ref": "hooks/topic#tree" },
      "check": { "$ref": "hooks/topic#check" },
    } },
  };
  if (asChild) {
    related.x = (selected.x || 0) + (selected.children || []).length * (NODE_W + GAP_X);
    related.y = (selected.y || 0) + NODE_H + GAP_Y;
  } else {
    related.x = selected.x || 0;
    related.y = (selected.y || 0) - NODE_H - GAP_Y;
  }

  try {
    const stored = await api("PUT", "/objects/" + slug, related);
    byId[slug] = Object.assign(related, stored);
    topics.push(byId[slug]);
    if (asChild) selected.children = (selected.children || []).concat([slug]);
    else selected.parents = (selected.parents || []).concat([slug]);
    await saveTopic(selected, { quiet: true });
    ui.childname.value = "";
    populateRoots();
    render();
    openPanel(selected);
    say(`${asChild ? "child" : "parent"} added`);
  } catch (err) {
    say(`add ${relation} failed — ${err.message}`);
  }
}

ui.addchild.addEventListener("click", () => addRelated("child"));
ui.addparent.addEventListener("click", () => addRelated("parent"));

ui.del.addEventListener("click", async () => {
  if (!selected) return;
  const t = selected;
  if (!confirm(`Delete "${t.title || t["@id"]}" and unlink it from ${(t.parents || []).length} parent(s)?`)) return;
  try {
    for (const id of (t.parents || [])) {
      const p = byId[id];
      if (!p) continue;
      p.children = (p.children || []).filter((c) => c !== t["@id"]);
      await saveTopic(p, { quiet: true });
    }
    for (const id of (t.children || [])) {
      const ch = byId[id];
      if (!ch) continue;
      ch.parents = (ch.parents || []).filter((x) => x !== t["@id"]);
      await saveTopic(ch, { quiet: true });
    }
    await api("DELETE", "/objects/" + t["@id"]);
    topics = topics.filter((x) => x["@id"] !== t["@id"]);
    delete byId[t["@id"]];
    closePanel();
    populateRoots();
    render();
  } catch (err) {
    say("delete failed — " + err.message);
  }
});

ui.newroot.addEventListener("click", async () => {
  const name = prompt("Title of the new root topic?");
  if (!name) return;
  let slug = "topics/" + slugify(name), n = 2;
  while (byId[slug]) slug = "topics/" + slugify(name) + "-" + n++;
  const t = {
    "@context": "https://sodea.org/context/1",
    "@id": slug, "@type": "Topic", "slug": slug,
    "title": name, "note": "", "parents": [], "children": [],
    "order": (topics.length + 1) * 10, "tags": ["mindmap"],
    "installed": new Date().toISOString().slice(0, 10),
    "x": 0, "y": Math.max(0, ...topics.map((x) => (x.y || 0))) + NODE_H + GAP_Y,
    "_private": { hooks: {
      "to_text": { "$ref": "hooks/topic#to_text" },
      "to_short": { "$ref": "hooks/topic#to_short" },
      "tree": { "$ref": "hooks/topic#tree" },
      "check": { "$ref": "hooks/topic#check" },
    } },
  };
  try {
    const stored = await api("PUT", "/objects/" + slug, t);
    byId[slug] = Object.assign(t, stored);
    topics.push(byId[slug]);
    populateRoots();
    render();
    fit();
  } catch (err) {
    say("new root failed — " + err.message);
  }
});

window.addEventListener("resize", () => fit());
load().catch((err) => say("cannot load — " + err.message));
