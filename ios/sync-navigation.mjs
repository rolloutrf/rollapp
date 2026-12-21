import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "lucide-react";

// Keep the symbol identifiers used by SwiftUI. The vectors come from the web dependency.
const glyphs = {
  "arrow.left": "ArrowLeft", "chevron.left": "ChevronLeft", "chevron.right": "ChevronRight",
  "chevron.up": "ChevronUp", "arrow.up": "ArrowUp", "arrow.up.right": "ArrowUpRight",
  "arrow.clockwise": "RefreshCw", "arrow.counterclockwise": "RotateCcw", trash: "Trash2",
  ellipsis: "Ellipsis", pencil: "Pencil", gearshape: "Settings", power: "Power",
  "line.3.horizontal": "GripHorizontal", "square.3.layers.3d": "Layers",
  "rectangle.portrait.and.arrow.right": "LogOut", qrcode: "QrCode", network: "Network",
  minus: "Minus", link: "Link", "doc.on.doc": "Copy", "calendar.badge.clock": "CalendarClock",
  "bubble.left": "MessageCircle", "circle.circle": "CircleDot", checkmark: "Check",
  magnifyingglass: "Search", lock: "Lock", "person.2": "Users", "person.3": "UsersRound",
  "book.closed": "Book", "doc.text": "FileText", "doc.richtext": "FileUser", diamond: "Diamond",
  "person.text.rectangle": "Contact", "cross.case": "BriefcaseMedical", pills: "Pill",
  "bed.double": "BedDouble", "figure.run": "Activity", sparkles: "Sparkles", map: "Map",
  "text.quote": "Quote", target: "Target", "chart.line.uptrend.xyaxis": "ChartNoAxesCombined",
  "person.crop.rectangle.stack": "ContactRound", "doc.text.magnifyingglass": "FileSearch",
  "checkmark.seal": "BadgeCheck", alarm: "AlarmClock", "calendar.badge.checkmark": "CalendarCheck",
};
const root = new URL("./Rollapp/Assets.xcassets/Navigation/", import.meta.url);
const template = readFileSync(new URL("plus.imageset/Contents.json", root));
for (const [symbol, name] of Object.entries(glyphs)) {
  const dir = new URL(symbol + ".imageset/", root);
  mkdirSync(dir, { recursive: true });
  const svg = renderToStaticMarkup(createElement(icons[name], { color: "#000000", "aria-hidden": true }));
  writeFileSync(new URL("Contents.json", dir), template);
  writeFileSync(new URL("icon.svg", dir), svg + "\n");
}
