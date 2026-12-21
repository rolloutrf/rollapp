import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { story } from "../../src/modules/reality/story.js";

const source = new URL("../Rollapp/Resources/reality-story.json", import.meta.url);
assert.deepEqual(JSON.parse(readFileSync(source, "utf8")), story.map(([id, title, text]) => ({ id, title, text })));
console.log("PASS iOS Reality chapters match the web story");
