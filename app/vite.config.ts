/**
 * Builds the in-chat cycle card into one self-contained HTML file,
 * dist/view/view.html: MCP App views run in a sandbox with no other files.
 */
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

function inlineEverything(): Plugin {
  return {
    name: "inline-everything",
    enforce: "post",
    generateBundle(_options, bundle) {
      const html = Object.values(bundle).find(
        (f) => f.type === "asset" && f.fileName.endsWith(".html"),
      );
      if (!html || html.type !== "asset") return;
      let text = String(html.source);
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === "chunk" && file.isEntry) {
          const tag = new RegExp(`<script[^>]*src="[^"]*${file.fileName}"[^>]*></script>`);
          const code = file.code.replace(/<\/script/gi, "<\\/script");
          text = text.replace(tag, () => `<script type="module">${code}</script>`);
          delete bundle[name];
        } else if (file.type === "asset" && file.fileName.endsWith(".css")) {
          const tag = new RegExp(`<link[^>]*href="[^"]*${file.fileName}"[^>]*>`);
          text = text.replace(tag, () => `<style>${String(file.source)}</style>`);
          delete bundle[name];
        }
      }
      html.source = text;
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [inlineEverything()],
  build: {
    outDir: fileURLToPath(new URL("../dist/view", import.meta.url)),
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 100_000,
    rollupOptions: { input: fileURLToPath(new URL("./view.html", import.meta.url)) },
  },
});
