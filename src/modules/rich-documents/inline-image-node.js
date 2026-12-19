import { safeImageAlignment } from "./inline-image-alignment.js";
import Image from "@tiptap/extension-image";
import { Plugin } from "@tiptap/pm/state";
import { blockHTML } from "./inline-table-markdown.js";

// Ordinary image Markdown discards dimensions and cannot quote every caption.
// Reuse the canonical block reader shared by editing and public documents.
export const InlineImage = Image.extend({
  addAttributes() {
    const attributes = this.parent();
    return { ...attributes, alignment: { default: null, parseHTML: element => safeImageAlignment(element.getAttribute("data-image-align")), renderHTML: attrs => ({ "data-image-align": safeImageAlignment(attrs.alignment) }) }, ...Object.fromEntries(["width", "height"].map(name => [name, {
      ...attributes[name],
      parseHTML: element => {
        const value = element.getAttribute(name);
        return element.getAttribute(`data-${name}-number`) === "true" && value != null && Number.isFinite(Number(value)) ? Number(value) : value;
      },
      renderHTML: attrs => ({ [name]: attrs[name], [`data-${name}-number`]: typeof attrs[name] === "number" ? "true" : null }),
    }])) };
  },
  renderHTML(props) {
    const [tag, attributes] = this.parent(props);
    const { width, height } = props.node.attrs;
    // ProseMirror applies attributes in order. Setting src on a detached image
    // before loading="lazy" can already dispatch an eager request.
    const { src, ...rest } = attributes;
    return [tag, { ...rest, decoding: "async", ...(width && height ? { loading: "lazy" } : {}), src }];
  },
  addProseMirrorPlugins() {
    return [new Plugin({
      view({ dom }) {
        function reveal({ target }) {
          if (target.tagName === "IMG" && target.naturalWidth > 0) target.dataset.photoState = "ready";
        }
        dom.addEventListener("load", reveal, true);
        return { destroy: () => dom.removeEventListener("load", reveal, true) };
      },
    })];
  },
  renderMarkdown(node, helpers) {
    const { src = "", alt = "", title, width, height, alignment } = node.attrs || {};
    return alignment != null || width != null || height != null || title != null || src.startsWith("/") || /[\s()]/.test(src) || /[\[\]\r\n\t]/.test(alt)
      ? blockHTML(node) : this.parent(node, helpers);
  },
});
