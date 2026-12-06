// A small Markdown renderer for the manager's own GitHub release notes: headings, lists,
// paragraphs, **bold**, *italic*, `code` and [links](url). The output is sanitized anyway.
import { sanitizeHtml } from "./html";

function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inline(text: string): string {
  const codes: string[] = [];
  let out = escape(text).replace(/`([^`]+)`/g, (_, c: string) => {
    codes.push(`<code>${c}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_(?!\s)(.+?)_(?!\w)/g, "$1<em>$2</em>");
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]);
}

export function markdownToHtml(markdown: string): string {
  const html: string[] = [];
  let list: "ul" | "ol" | null = null;
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length) html.push(`<p>${inline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };
  const closeList = () => {
    if (list) html.push(`</${list}>`);
    list = null;
  };
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushParagraph();
      closeList();
    } else if (heading) {
      flushParagraph();
      closeList();
      // Release notes use ##/### under the dialog's own heading: render them a step smaller.
      const level = Math.min(6, heading[1].length + 2);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flushParagraph();
      closeList();
      html.push("<hr>");
    } else if (bullet || numbered) {
      flushParagraph();
      const kind = bullet ? "ul" : "ol";
      if (list !== kind) {
        closeList();
        html.push(`<${kind}>`);
        list = kind;
      }
      html.push(`<li>${inline((bullet ?? numbered)![1])}</li>`);
    } else if (list && /^\s+\S/.test(raw)) {
      // A wrapped list item.
      const last = html.pop()!;
      html.push(last.replace(/<\/li>$/, ` ${inline(line.trim())}</li>`));
    } else {
      closeList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  closeList();
  return sanitizeHtml(html.join("\n"));
}

/**
 * The part of a release's notes worth showing in the app: what changed. Drops the
 * "What's new in x" heading (the dialog names the version), the "how to update" line and the
 * download instructions after the `---`.
 */
export function releaseNotesBody(notes: string): string {
  const lines = notes.replace(/\r\n?/g, "\n").split("\n");
  const end = lines.findIndex((l) => /^\s*---+\s*$/.test(l));
  return (end >= 0 ? lines.slice(0, end) : lines)
    .filter((l) => !/^#{1,6}\s+what'?s new in\b/i.test(l.trim()))
    .filter((l) => !/^update from inside the app\b/i.test(l.trim()))
    .join("\n")
    .trim();
}
