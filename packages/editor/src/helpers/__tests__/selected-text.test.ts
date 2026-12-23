/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 */

import { Editor } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { getEditorRefHelpers } from "../editor-ref";

describe("the selected text of an editor", () => {
  let editor: Editor;

  const open = (content: string) => {
    editor = new Editor({
      element: document.createElement("div"),
      content,
      extensions: [StarterKit.configure({ trailingNode: false })],
    });
    return getEditorRefHelpers({
      editor,
      provider: undefined,
      getEditorMetaData: () => ({ file_assets: [], user_mentions: [] }),
    });
  };

  /** Selects from the start of one piece of text to the end of another. */
  const select = (first: string, last = first) => {
    let from = 0;
    let to = 0;
    editor.state.doc.descendants((node, pos) => {
      if (!node.isText || !node.text) return;
      if (node.text.includes(first)) from = pos + node.text.indexOf(first);
      if (node.text.includes(last)) to = pos + node.text.indexOf(last) + last.length;
    });
    editor.commands.setTextSelection({ from, to });
  };

  afterEach(() => editor.destroy());

  it("is nothing without a selection", () => {
    const ref = open("<p>One two three</p>");
    expect(ref.getSelectedText()).toBeNull();
    ref.insertText("four");
    expect(editor.getHTML()).toBe("<p>One two three</p>");
  });

  it("is only the selected part of a paragraph, and only that part changes", () => {
    const ref = open("<p>One <strong>two</strong> three</p><p>Four</p>");
    select("two");
    expect(ref.getSelectedText()).toBe("<strong>two</strong>");
    ref.insertText("<strong>2</strong>");
    expect(editor.getHTML()).toBe("<p>One <strong>2</strong> three</p><p>Four</p>");
  });

  it("keeps the text around a selection that spans paragraphs", () => {
    const ref = open("<p>One two</p><p>three four</p><p>Five</p>");
    select("two", "three");
    expect(ref.getSelectedText()).toBe("<p>two</p><p>three</p>");
    ref.insertText("<p>2</p><p>3</p>");
    expect(editor.getHTML()).toBe("<p>One 2</p><p>3 four</p><p>Five</p>");
  });

  it("puts one paragraph in the place of two", () => {
    const ref = open("<p>One</p><p>Two</p><p>Three</p>");
    select("One", "Two");
    ref.insertText("<p>Both</p>");
    expect(editor.getHTML()).toBe("<p>Both</p><p>Three</p>");
  });

  it("leaves a heading and a list what they are", () => {
    const ref = open("<h2>Plan</h2><ul><li><p>First</p></li><li><p>Second</p></li></ul>");
    select("Plan", "Second");
    const html = ref.getSelectedText() ?? "";
    ref.insertText(html.replace("First", "1st"));
    expect(editor.getHTML()).toBe("<h2>Plan</h2><ul><li><p>1st</p></li><li><p>Second</p></li></ul>");
  });
});
