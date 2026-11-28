import assert from "node:assert/strict";
import { test } from "node:test";
import { LANGUAGE_STORAGE_KEY, messages, readLanguage, saveLanguage, translator } from "../lib/i18n.ts";
import { formatUnits } from "../lib/format.ts";

test("English and Turkish contain the same messages and interpolation values", () => {
  assert.deepEqual(Object.keys(messages.en).sort(), Object.keys(messages.tr).sort());
  for (const key of Object.keys(messages.en) as (keyof typeof messages.en)[]) {
    const placeholders = (text: string) => [...new Set(text.match(/\{\d+\}/g) ?? [])].sort();
    assert.deepEqual(placeholders(messages.en[key]), placeholders(messages.tr[key]), key);
  }
});

test("the Turkish UI avoids the prohibited wording", () => {
  const banned = /(?<!\p{L})(?:ilk|gizli|anonim|kanıtlanabilir en iyi|peppol sertifikalı|devrim(?:sel)?|kusursuz|sihir)(?!\p{L})/u;
  for (const text of Object.values(messages.tr)) assert.doesNotMatch(text.toLocaleLowerCase("tr-TR"), banned);
});

test("English is the default and the selected language can be read from storage", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  assert.equal(readLanguage(storage), "en");
  saveLanguage(storage, "tr");
  assert.equal(values.get(LANGUAGE_STORAGE_KEY), "tr");
  assert.equal(readLanguage(storage), "tr");
  assert.equal(readLanguage({ getItem: () => { throw new Error("blocked"); } }), "en");
  assert.doesNotThrow(() => saveLanguage({ setItem: () => { throw new Error("blocked"); } }, "tr"));
  assert.equal(translator("en")("Audit this round"), "Audit this round");
  assert.equal(translator("tr")("Audit this round"), "Bu turu denetle");
  assert.equal(formatUnits(37_900_000_000n), "€37,900");
});
