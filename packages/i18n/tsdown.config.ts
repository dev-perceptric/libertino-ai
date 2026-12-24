import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "tsdown";

const LOCALES = path.resolve(import.meta.dirname, "src/locales");
const LANGUAGES = path.resolve(import.meta.dirname, "dist/languages");

type Texts = { [key: string]: string | Texts };

/** Adds the texts to the target. Two files may share a group, but never a text. */
const merge = (target: Texts, texts: Texts, from: string, group = "") => {
  for (const [key, value] of Object.entries(texts)) {
    const known = target[key];
    if (known === undefined) target[key] = typeof value === "string" ? value : structuredClone(value);
    else if (typeof known === "object" && typeof value === "object") merge(known, value, from, `${group}${key}.`);
    else throw new Error(`[i18n] ${from} has "${group}${key}", which another file has too.`);
  }
};

const files = () =>
  fs
    .readdirSync(LOCALES, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => path.join(LOCALES, file));

/** One file per language, so the app downloads its texts in one go and finds each one with a single look-up. */
const writeLanguages = () => {
  const languages = new Map<string, Texts>();
  for (const file of files()) {
    const language = path.basename(path.dirname(file));
    const texts = languages.get(language) ?? {};
    merge(texts, JSON.parse(fs.readFileSync(file, "utf8")) as Texts, path.relative(LOCALES, file));
    languages.set(language, texts);
  }
  fs.mkdirSync(LANGUAGES, { recursive: true });
  for (const [language, texts] of languages) {
    fs.writeFileSync(path.join(LANGUAGES, `${language}.json`), JSON.stringify(texts));
  }
};

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  platform: "neutral",
  exports: true,
  plugins: [
    {
      name: "languages",
      buildStart() {
        for (const file of files()) this.addWatchFile(file);
      },
      writeBundle: writeLanguages,
    },
  ],
});
