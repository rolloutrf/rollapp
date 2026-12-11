import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { build } from "vite";
import { smokeOrigin } from "./smoke-server.mjs";

// Checkout tests exercise repeated full-page navigations. Build once so each
// reload uses the same production bundle, with only the HTTP client replaced.
export async function checkoutSmokeServer(fixtureName, app = express()) {
  const outDir = await mkdtemp(join(tmpdir(), "rollapp-checkout-build-"));
  let httpServer;
  async function close() {
    if (httpServer?.listening) await new Promise(resolve => httpServer.close(resolve));
    await rm(outDir, { recursive: true, force: true });
  }
  try {
    await build({
      logLevel: "error",
      build: { outDir, sourcemap: false, reportCompressedSize: false },
      plugins: [{
        name: "checkout-browser-fixture", enforce: "pre",
        transform(code, id) {
          if (id.endsWith("/src/modules/runtime/api.js")) {
            return code + "\nObject.assign(api, window[" + JSON.stringify(fixtureName) + "].api);";
          }
        },
      }],
    });
    app.use("/api", (_req, res) => res.sendStatus(404));
    app.use(express.static(outDir));
    app.get("*splat", (_req, res) => res.sendFile("index.html", { root: outDir }));
    httpServer = app.listen(0, "127.0.0.1");
    await once(httpServer, "listening");
    return { origin: smokeOrigin({ httpServer }), close };
  } catch (error) {
    await close();
    throw error;
  }
}
