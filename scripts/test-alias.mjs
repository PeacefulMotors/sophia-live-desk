/** Lets node:test load app files that use the "@/" alias or leave off the extension. */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";

const src = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    const base = specifier.startsWith("@/") ? new URL(specifier.slice(2), src) : /^\.\.?\//.test(specifier) && context.parentURL?.startsWith(src.href) ? new URL(specifier, context.parentURL) : null;
    if (base) {
      for (const ext of ["", ".ts", ".tsx", "/index.ts"]) {
        const url = new URL(base.href + ext);
        if (/\.\w+$/.test(url.pathname) && existsSync(url)) return next(url.href, context);
      }
    }
    return next(specifier, context);
  },
});
