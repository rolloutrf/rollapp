// Draw the leaders in screen space from the two actual 3D positions.
// They leave the scene as soon as the viewer starts looking around.
export function makeNotes(canvas) {
  const layer = document.createElement("canvas");
  layer.setAttribute("aria-hidden", "true");
  layer.className = "reality-notes";
  canvas.after(layer);
  const ctx = layer.getContext("2d");
  const hits = [];
  let prev = "",
    last;
  function layout(mode, cam, links, w, h) {
    const key = mode + ":" + w + ":" + h;
    if (prev === key) return;
    prev = key;
    last = [mode, cam, links, w, h];
    hits.length = 0;
    layer.hidden = mode !== "all";
    if (layer.hidden) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    layer.width = Math.round(w * dpr);
    layer.height = Math.round(h * dpr);
    ctx.scale(dpr, dpr);
    const point = (v) => {
      const pt = v.clone().project(cam);
      return [((1 + pt.x) * w) / 2, ((1 - pt.y) * h) / 2];
    };
    const portrait = w / h < 0.97;
    const large = (w >= 675 && h >= 445 && w / h >= 1.28) || (w >= 915 && h > 580);
    const size = Math.max(20, Math.min(31, h * 0.038, w * 0.052));
    const small = 13;
    function note(id, sign, title, subtitle, end, y, ink) {
      const x = portrait ? w / 2 : sign === 1 ? w * 0.046 : w * 0.954;
      const [ex, ey] = end;
      const describe = large || (h >= 670 && portrait);
      const ty = y - (describe ? small * 0.55 : 0);
      const font = "600 " + size + 'px "Geist Variable", sans-serif';
      const subfont = "500 " + small + 'px "Geist Variable", sans-serif';
      ctx.font = font;
      const word = ctx.measureText(title).width;
      ctx.font = subfont;
      const width = describe ? Math.max(word, ctx.measureText(subtitle).width) : word;
      const cx = portrait ? x : x + sign * width * 0.45;
      const rad = Math.max(width * 0.97, 68);
      ctx.save();
      ctx.translate(cx, y);
      ctx.scale(portrait ? 0.88 : 1.37, Math.min(1, ((size + small) * 1.55) / rad));
      const bg = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
      bg.addColorStop(0, "rgba(2,11,31,.88)");
      bg.addColorStop(0.45, "rgba(3,12,32,.58)");
      bg.addColorStop(1, "rgba(2,9,27,0)");
      ctx.fillStyle = bg;
      ctx.fillRect(-rad, -rad, 2 * rad, 2 * rad);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.93;
      ctx.shadowColor = "#041227";
      ctx.shadowBlur = 5;
      const outward = portrait ? -sign : sign;
      const sx = x + outward * ((portrait ? 0.5 : 1) * word + 11);
      const reach = (ex - sx) * outward;
      const sy = ty - size * 0.035;
      ctx.beginPath();
      if (reach > 6) {
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + outward * reach * 0.49, sy);
      } else {
        const edge = y + (ey < y ? -1 : 1) * (describe ? size * 0.92 : size * 0.7);
        ctx.moveTo(x + sign * word * 0.47, edge);
      }
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex, ey, 4.6, 0, Math.PI * 2);
      ctx.fillStyle = "#08152c";
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex, ey, 2, 0, Math.PI * 2);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.textAlign = portrait ? "center" : sign === 1 ? "left" : "right";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = 1;
      ctx.font = font;
      ctx.fillText(title, x, ty);
      if (describe) {
        ctx.fillStyle = "#fffaf1";
        ctx.font = subfont;
        ctx.fillText(subtitle, x, ty + size * 0.68 + 4);
      }
      ctx.restore();
      const half = Math.max(23, size * 0.94);
      hits.push({
        id,
        x: x + (portrait ? -width * 0.5 : sign < 0 ? -width : 0) - 8,
        y: y - half,
        w: width + 16,
        h: half * 2,
      });
    }
    const orb = (links[1] ?? links[0]).orb;
    const at = orb.p.clone();
    at.x += orb.r * (links[1] && portrait ? -0.68 : 0.85);
    at.y -= orb.r * (!links[1] && !portrait ? -0.37 : portrait ? 0.83 : 0.68);
    const end = point(at);
    const anchor = point(links[0].spirit.anchor);
    note(
      "spirit",
      1,
      "Дух",
      "Связь с источником",
      anchor,
      portrait ? anchor[1] + 9 : Math.max(89, h * 0.18),
      "#ffdb91",
    );
    note(
      "soul",
      -1,
      "Душа",
      "Чувства и память",
      end,
      portrait ? end[1] + 0.068 * h : links[1] ? h * 0.502 : h * 0.37,
      "#8cffff",
    );
  }
  document.fonts?.ready.then(() => {
    if (last && layer.isConnected) {
      prev = "";
      layout(...last);
    }
  });
  return {
    layout,
    dispose() {
      last = null;
      layer.remove();
    },
    hit(x, y) {
      if (layer.hidden || layer.closest("[data-hidden]")) return;
      return hits.find((a) => x > a.x && x < a.x + a.w && y > a.y && y < a.y + a.h)?.id;
    },
  };
}
