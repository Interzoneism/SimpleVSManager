import { describe, expect, it } from "vitest";
import { markdownToHtml, releaseNotesBody } from "./markdown";

const notes = `## What's new in 3.0.5

### New
- **Mod configs tab:** a new checkbox hides \`config.json\` files.

### Fixes
- One fix
- Another, see [the page](https://example.com/x).

Update from inside the app with **Update and restart**. Your settings are kept.

---

Download the file for your system:
- Windows`;

describe("releaseNotesBody", () => {
  it("keeps only the changes", () => {
    const body = releaseNotesBody(notes);
    expect(body.startsWith("### New")).toBe(true);
    expect(body).not.toMatch(/What's new|Download|Update from inside/);
    expect(body.trim().endsWith("[the page](https://example.com/x).")).toBe(true);
  });
});

describe("markdownToHtml", () => {
  it("renders headings, lists and inline styles", () => {
    const html = markdownToHtml(releaseNotesBody(notes));
    expect(html).toContain("<h5>New</h5>");
    expect(html).toContain("<li><strong>Mod configs tab:</strong> a new checkbox hides <code>config.json</code> files.</li>");
    expect(html).toContain('<a href="https://example.com/x">the page</a>');
    expect(html.match(/<ul>/g)).toHaveLength(2);
  });

  it("escapes HTML and leaves code alone", () => {
    const html = markdownToHtml("a <script>x</script> `**not bold**` *it*");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<code>**not bold**</code>");
    expect(html).toContain("<em>it</em>");
  });
});
