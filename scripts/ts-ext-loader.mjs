import { pathToFileURL } from "node:url";
import path from "node:path";

export async function resolve(specifier, context, nextResolve) {
  const isRelative =
    specifier.startsWith("./") || specifier.startsWith("../");
  const hasExtension = /\.[a-zA-Z0-9]+$/.test(specifier);

  if (specifier.startsWith("@/")) {
    const absolute = path.resolve("src", specifier.slice(2));
    try {
      return await nextResolve(pathToFileURL(`${absolute}.ts`).href, context);
    } catch {
      return nextResolve(pathToFileURL(absolute).href, context);
    }
  }

  if (isRelative && !hasExtension) {
    try {
      return await nextResolve(`${specifier}.ts`, context);
    } catch {
      return nextResolve(specifier, context);
    }
  }

  return nextResolve(specifier, context);
}
