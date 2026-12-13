// A small, strict Markdown renderer for notes.
//
// Deliberately a subset, and deliberately paranoid: everything is escaped first,
// so no HTML in a note can ever become markup. That is the same rule the wider app
// follows — a note is data.
//
// Supported: headings, paragraphs, fenced code, inline code, bold, italic,
// strikethrough, links, bare URLs, lists, quotes, rules. Single newlines inside a
// paragraph are line breaks, because notes are written one sentence per line.
//
// The urn reference chips are not Markdown, so the caller supplies `chip(...)`.

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => ESCAPES[c]);
}

function inline(text, opts) {
  const slots = [];
  const hold = (html) => {
    slots.push(html);
    return `\u0000${slots.length - 1}\u0000`;
  };

  let out = escapeHtml(text);

  // inline code: `like this`
  out = out.replace(/`([^`]+)`/g, (m, inner) => hold(`<code>${inner}</code>`));

  // an image: ![alt](/media/<sha>.<ext>) — the space's own media only, never a remote
  // host, so opening a note cannot make the reader's browser call out somewhere else
  // an optional size follows in braces: ![alt](/media/x.png){w=320} or {w=320 h=200}.
  // Digits only, so a note cannot smuggle an attribute through the size.
  out = out.replace(/!\[([^\]]*)\]\((\/media\/[A-Za-z0-9._%\/-]+)\)(\{[^}]*\})?/g,
    (m, alt, url, size) => {
      let attrs = "";
      if (size) {
        const w = /(?:^|[{,\s])w(?:idth)?=([0-9]{1,4})/.exec(size);
        const h = /(?:^|[{,\s])h(?:eight)?=([0-9]{1,4})/.exec(size);
        if (w) attrs += ` width="${Number(w[1])}"`;
        if (h) attrs += ` height="${Number(h[1])}"`;
      }
      return hold(`<img src="${url}" alt="${alt}" loading="lazy"${attrs}>`);
    });

  // a remote image is shown as a link rather than fetched: the alt text becomes the label
  out = out.replace(/!\[([^\]]*)\]\((https?:[^\s)]+)\)/g,
    (m, alt, url) => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${alt || url}</a>`));

  // markdown link: [label](url) — only http(s), so nothing exotic gets a scheme
  out = out.replace(/\[([^\]]+)\]\((https?:[^\s)]+)\)/g,
    (m, label, url) => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`));

  // a urn reference with its action, before bare URLs so `go.` wins
  if (opts && opts.chip) {
    out = out.replace(/\b(go|popup)\.((?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+|urn:[A-Za-z0-9:_-]+)(#[A-Za-z0-9_-]+)?/g,
      (m, act, urn, frag) => hold(opts.chip(act, urn, frag ? frag.slice(1) : "", m)));
  }

  // bare urls and www hosts
  // a trailing full stop or comma belongs to the sentence, not to the address
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (m, pre, url) => {
    const tail = (url.match(/[.,;:!?]+$/) || [""])[0];
    const clean = tail ? url.slice(0, -tail.length) : url;
    return `${pre}${hold(`<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`)}${tail}`;
  });
  out = out.replace(/(^|[\s(])(www\.[^\s<)]+)/g, (m, pre, url) => {
    const tail = (url.match(/[.,;:!?]+$/) || [""])[0];
    const clean = tail ? url.slice(0, -tail.length) : url;
    return `${pre}${hold(`<a href="https://${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`)}${tail}`;
  });

  // emphasis, on what is left
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  // underscores only at word boundaries: to_text must not become to<em>text</em>
  out = out.replace(/(^|[^\w_])__([^_]+)__/g, "$1<strong>$2</strong>");
  out = out.replace(/(^|[^\w_])_([^_\s][^_]*)_(?=[^\w_]|$)/g, "$1<em>$2</em>");

  return out.replace(/\u0000(\d+)\u0000/g, (m, i) => slots[Number(i)]);
}

function mdToHtml(source, opts = {}) {
  const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  let paragraph = [];

  const flush = () => {
    if (!paragraph.length) return;
    out.push(`<p>${inline(paragraph.join("\n"), opts).replace(/\n/g, "<br>")}</p>`);
    paragraph = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // fenced code
    const fence = line.match(/^```\s*([\w-]*)\s*$/);
    if (fence) {
      flush();
      const lang = fence[1];
      const body = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;                                   // closing fence
      const cls = lang ? ` class="language-${lang}"` : "";
      out.push(`<pre><code${cls}>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }

    if (!line.trim()) { flush(); i += 1; continue; }

    // a protected block (a fenced code block, held by the caller) stands alone
    if (/^@@CODE\d+@@$/.test(line.trim())) {
      flush();
      out.push(line.trim());
      i += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2].trim(), opts)}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      flush();
      out.push("<hr />");
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      out.push(`<blockquote>${mdToHtml(quote.join("\n"), opts)}</blockquote>`);
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      flush();
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i += 1;
      }
      out.push(`<ul>${items.map((t) => `<li>${inline(t, opts)}</li>`).join("")}</ul>`);
      continue;
    }

    const numbered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (numbered) {
      flush();
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i += 1;
      }
      out.push(`<ol>${items.map((t) => `<li>${inline(t, opts)}</li>`).join("")}</ol>`);
      continue;
    }

    paragraph.push(line);
    i += 1;
  }

  flush();
  return out.join("\n");
}

if (typeof window !== "undefined") {
  window.mdToHtml = mdToHtml;
  window.mdEscape = escapeHtml;
}
