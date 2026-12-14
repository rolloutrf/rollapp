import { readFile } from "node:fs/promises";
import information from "../../../shared/modules/runtime/ios-information.json" with { type: "json" };

function escapeHtml(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

// Public documents must work without the SPA, a session or third-party resources.
export function registerIosInformation(app, {
  production,
  template = new URL(production ? "../../../dist/ios-information.html" : "../../../ios-information.html", import.meta.url),
  content = information,
}) {
  const approved = content.privacyApproved === true && Boolean(content.publisher.trim());
  for (const page of ["privacy", "support"]) {
    app.get(`/ios/${page}`, async (_req, res) => {
      res.set({
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        "Referrer-Policy": "no-referrer",
      });
      const draft = page === "privacy" && !approved;
      if (draft && production) return res.status(404).end();
      const shell = await readFile(template, "utf8");
      const document = content[page];
      const title = escapeHtml(document.title);
      const email = escapeHtml(content.email);
      const contact = [
        content.publisher && `<p>${escapeHtml(content.publisher)}</p>`,
        `<p><a href="mailto:${email}">${email}</a></p>`,
      ].join("");
      const body = [
        `<h1>${title}</h1>`,
        draft && "<p>Предварительная редакция</p>",
        `<p>${escapeHtml(content.updated)}</p>`,
        `<p>${escapeHtml(document.intro)}</p>`,
        page === "support" && contact,
        ...document.sections.map(({ heading, text }) =>
          `<h2>${escapeHtml(heading)}</h2><p>${escapeHtml(text)}</p>`),
        page === "privacy" && contact,
        page === "privacy" && '<p><a href="/ios/support">Поддержка Rollapp</a></p>',
        page === "support" && (approved || !production) && '<p><a href="/ios/privacy">Политика конфиденциальности</a></p>',
      ].filter(Boolean).join("\n");
      res.type("html").send(shell.replace("{{title}}", () => title).replace("{{document}}", () => body));
    });
  }
}
