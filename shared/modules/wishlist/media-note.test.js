import assert from "node:assert/strict";
import test from "node:test";
import { mediaNoteContent } from "./media-note.js";

test("a single media note keeps its text unchanged", () => {
  assert.equal(mediaNoteContent({ content: "Весь конспект\nв одном документе" }), "Весь конспект\nв одном документе");
  assert.equal(mediaNoteContent({ summary: "Только старое резюме" }), "Только старое резюме");
});

test("legacy media note fields merge without losing their section meaning", () => {
  assert.equal(mediaNoteContent({
    summary: "Главный вывод",
    key_ideas: "Первая мысль\nВторая мысль",
    quotes: "",
    applications: "Попробовать завтра",
  }), "Краткое резюме\nГлавный вывод\n\nКлючевые идеи\nПервая мысль\nВторая мысль\n\nКак применить\nПопробовать завтра");
});

test("an empty legacy media note becomes an empty document", () => {
  assert.equal(mediaNoteContent(null), "");
  assert.equal(mediaNoteContent({ summary: " ", keyIdeas: "" }), "");
});
