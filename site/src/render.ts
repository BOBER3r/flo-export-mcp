/**
 * Renders the small markdown subset used in answers (**bold**, _italic_,
 * `code`, "- " bullets, paragraphs) into DOM nodes. Text is never parsed as
 * HTML, so neither model output nor export contents can inject markup.
 */

const INLINE = /(\*\*[^*]+\*\*|_[^_]+_|`[^`]+`)/g;

function inline(parent: HTMLElement, text: string) {
  for (const part of text.split(INLINE)) {
    if (!part) continue;
    let el: HTMLElement | null = null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      el = document.createElement("strong");
      el.textContent = part.slice(2, -2);
    } else if (part.startsWith("_") && part.endsWith("_") && part.length > 2) {
      el = document.createElement("em");
      el.textContent = part.slice(1, -1);
    } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      el = document.createElement("code");
      el.textContent = part.slice(1, -1);
    }
    parent.append(el ?? document.createTextNode(part));
  }
}

export function renderMarkdown(target: HTMLElement, source: string) {
  target.replaceChildren();
  const blocks = source.replace(/\r/g, "").split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    if (lines.length === 0) continue;
    let list: HTMLUListElement | null = null;
    let para: HTMLParagraphElement | null = null;
    for (const line of lines) {
      const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
      if (bullet) {
        para = null;
        if (!list) {
          list = document.createElement("ul");
          target.append(list);
        }
        const li = document.createElement("li");
        inline(li, (bullet[1] ?? "").replace(/^#+\s*/, ""));
        list.append(li);
      } else {
        list = null;
        const heading = /^#{1,6}\s+(.*)$/.exec(line);
        if (heading) {
          para = null;
          const h = document.createElement("p");
          h.className = "md-heading";
          inline(h, heading[1] ?? "");
          target.append(h);
          continue;
        }
        if (!para) {
          para = document.createElement("p");
          target.append(para);
        } else {
          para.append(document.createElement("br"));
        }
        inline(para, line);
      }
    }
  }
}
