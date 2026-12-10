"use strict";
/* Small SVG chart kit for the journal. No library: every chart reads its colours from the CSS theme,
   has a hover/keyboard tooltip, and keeps marks thin (2px lines, 4px rounded bar ends, hairline grid). */
window.Charts = (() => {
  const NS = "http://www.w3.org/2000/svg";
  const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let uid = 0;

  function niceTicks(min, max, count = 4) {
    if (min === max) { min -= 1; max += 1; }
    const raw = (max - min) / count, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
    return { lo, hi, ticks };
  }
  const compact = (v) => {
    const a = Math.abs(v), s = v < 0 ? "-" : "";
    if (a >= 1e6) return s + "$" + (a / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M";
    if (a >= 1e3) return s + "$" + (a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "K";
    return s + "$" + (a % 1 ? a.toFixed(1) : a.toFixed(0));
  };

  function tipEl(host) {
    let t = host.querySelector(":scope > .tip");
    if (!t) { t = document.createElement("div"); t.className = "tip"; t.setAttribute("aria-hidden", "true"); host.appendChild(t); }
    return t;
  }
  function placeTip(host, tip, x, y, html) {
    tip.innerHTML = html; tip.classList.add("on");
    const w = host.clientWidth, tw = tip.offsetWidth;
    const left = Math.max(tw / 2 + 4, Math.min(w - tw / 2 - 4, x));
    tip.style.left = left + "px"; tip.style.top = y + "px";
  }
  const empty = (el, msg) => { el.innerHTML = `<div class="empty-chart">${esc(msg)}</div>`; };

  /* ---------- area / line with crosshair ---------- */
  // pts: [{ v, label, tip }]   opts: { height, color, fmt, empty, live }
  function area(el, pts, opts = {}) {
    if (!pts || pts.length < 2) return empty(el, opts.empty || "Not enough data yet.");
    const W = Math.max(280, el.clientWidth), H = opts.height || 260;
    const pad = { l: 50, r: 12, t: 14, b: 30 };
    const vals = pts.map((p) => p.v);
    const { lo, hi, ticks } = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 4);
    const N = pts.length - 1;
    const X = (i) => pad.l + (i / N) * (W - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    const color = opts.color || css("--win"), grid = css("--grid"), axis = css("--axis"), surf = css("--surface-solid");
    const id = "g" + ++uid;
    const line = pts.map((p, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p.v).toFixed(1)).join(" ");
    const fill = `${line} L${X(N).toFixed(1)} ${H - pad.b} L${pad.l} ${H - pad.b} Z`;
    let g = "";
    ticks.forEach((v) => {
      const y = Y(v).toFixed(1);
      g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" stroke="${v === 0 && lo < 0 ? axis : grid}" stroke-width="1" ${v === 0 && lo < 0 ? 'opacity=".6"' : ""}/>`;
      g += `<text x="${pad.l - 10}" y="${+y + 4}" text-anchor="end" font-size="11" fill="${axis}" class="num">${(opts.fmt || compact)(v)}</text>`;
    });
    const want = Math.min(6, pts.length), seen = new Set();
    for (let k = 0; k < want; k++) {
      const i = Math.round((k / Math.max(1, want - 1)) * N);
      if (seen.has(i) || !pts[i].label) continue; seen.add(i);
      const anchor = i === 0 ? "start" : i === N ? "end" : "middle";
      g += `<text x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="${anchor}" font-size="11" fill="${axis}">${esc(pts[i].label)}</text>`;
    }
    const dots = N <= 40 ? pts.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="3.2" fill="${surf}" stroke="${color}" stroke-width="2"/>`).join("") : "";
    const last = pts[N];
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(opts.label || "Chart")}">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".32"/><stop offset=".75" stop-color="${color}" stop-opacity=".04"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      ${g}
      <path d="${fill}" fill="url(#${id})"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <circle cx="${X(N).toFixed(1)}" cy="${Y(last.v).toFixed(1)}" r="4.5" fill="${color}" stroke="${surf}" stroke-width="2"/>
      <line class="cx" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" stroke="${css("--text-2")}" stroke-width="1" opacity="0"/>
      <circle class="cd" r="5" fill="${color}" stroke="${surf}" stroke-width="2" opacity="0"/>
      <rect x="${pad.l}" y="0" width="${W - pad.l - pad.r}" height="${H}" fill="transparent" class="hit"/>
    </svg>`;
    const svg = el.querySelector("svg"), cx = svg.querySelector(".cx"), cd = svg.querySelector(".cd"), tip = tipEl(el);
    let cur = -1;
    const show = (i) => {
      cur = i; const p = pts[i], x = X(i), y = Y(p.v), s = el.clientWidth / W;
      cx.setAttribute("x1", x); cx.setAttribute("x2", x); cx.setAttribute("opacity", ".5");
      cd.setAttribute("cx", x); cd.setAttribute("cy", y); cd.setAttribute("opacity", "1");
      placeTip(el, tip, x * s, y * s, p.tip);
    };
    const hide = () => { cur = -1; cx.setAttribute("opacity", "0"); cd.setAttribute("opacity", "0"); tip.classList.remove("on"); };
    svg.addEventListener("pointermove", (ev) => {
      const r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) * (W / r.width);
      show(Math.max(0, Math.min(N, Math.round(((x - pad.l) / (W - pad.l - pad.r)) * N))));
    });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") { ev.preventDefault(); show(Math.max(0, Math.min(N, (cur < 0 ? N : cur) + (ev.key === "ArrowRight" ? 1 : -1)))); }
      if (ev.key === "Escape") hide();
    });
  }

  /* ---------- vertical bars, diverging around zero ---------- */
  // items: [{ label, v, tip }]  opts: { height, fmt, empty, label }
  function bars(el, items, opts = {}) {
    if (!items || !items.length || items.every((d) => !d.v)) return empty(el, opts.empty || "No closed trades yet.");
    const W = Math.max(260, el.clientWidth), H = opts.height || 220;
    const pad = { l: 50, r: 8, t: 12, b: 28 };
    const vals = items.map((d) => d.v);
    const { lo, hi, ticks } = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 4);
    const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    const band = (W - pad.l - pad.r) / items.length, bw = Math.max(4, Math.min(34, band * 0.62));
    const win = css("--win"), loss = css("--loss"), grid = css("--grid"), axis = css("--axis"), zero = css("--axis");
    let g = "";
    ticks.forEach((v) => {
      const y = Y(v).toFixed(1);
      g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" stroke="${grid}"/>`;
      g += `<text x="${pad.l - 10}" y="${+y + 4}" text-anchor="end" font-size="11" fill="${axis}">${(opts.fmt || compact)(v)}</text>`;
    });
    const y0 = Y(0), r = 4;
    const every = Math.ceil(items.length / Math.max(1, Math.floor((W - pad.l) / 46)));
    const marks = items.map((d, i) => {
      const cx = pad.l + band * i + band / 2, x = cx - bw / 2, y = Y(d.v), h = Math.abs(y - y0);
      let path = "";
      if (h > 0.5) {
        const rr = Math.min(r, h, bw / 2);
        path = d.v >= 0
          ? `M${x} ${y0} V${y + rr} Q${x} ${y} ${x + rr} ${y} H${x + bw - rr} Q${x + bw} ${y} ${x + bw} ${y + rr} V${y0} Z`
          : `M${x} ${y0} V${y - rr} Q${x} ${y} ${x + rr} ${y} H${x + bw - rr} Q${x + bw} ${y} ${x + bw} ${y - rr} V${y0} Z`;
      }
      const lab = i % every === 0 ? `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" fill="${axis}">${esc(d.label)}</text>` : "";
      return `<g data-i="${i}">${path ? `<path d="${path}" fill="${d.v >= 0 ? win : loss}"/>` : ""}${lab}<rect class="hit" x="${pad.l + band * i}" y="${pad.t}" width="${band}" height="${H - pad.t - pad.b}" fill="transparent"/></g>`;
    }).join("");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(opts.label || "Bar chart")}">${g}<line x1="${pad.l}" x2="${W - pad.r}" y1="${y0}" y2="${y0}" stroke="${zero}" opacity=".55"/>${marks}</svg>`;
    hoverBars(el, W, items, (i) => ({ x: pad.l + band * i + band / 2, y: Math.min(Y(items[i].v), y0) }));
  }

  /* ---------- horizontal bars (ranked categories) ---------- */
  // items: [{ label, v, sub, tip }]
  function hbars(el, items, opts = {}) {
    if (!items || !items.length) return empty(el, opts.empty || "Nothing to show yet.");
    const W = Math.max(260, el.clientWidth), row = 34, H = items.length * row + 6;
    const labelW = Math.min(150, W * 0.36), valW = 74;
    const vals = items.map((d) => d.v), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals) || 1;
    const span = hi - lo || 1, x0 = labelW + ((0 - lo) / span) * (W - labelW - valW);
    const X = (v) => labelW + ((v - lo) / span) * (W - labelW - valW);
    const win = css("--win"), loss = css("--loss"), text = css("--text-2"), axis = css("--axis"), track = css("--surface-2");
    const marks = items.map((d, i) => {
      const y = i * row + 8, h = 16, a = Math.min(X(d.v), x0), w = Math.max(d.v ? 3 : 0, Math.abs(X(d.v) - x0));
      return `<g data-i="${i}">
        <text x="0" y="${y + 12}" font-size="12" fill="${text}">${esc(d.label)}</text>
        <rect x="${labelW}" y="${y}" width="${W - labelW - valW}" height="${h}" rx="4" fill="${track}"/>
        ${w ? `<rect x="${a}" y="${y}" width="${w}" height="${h}" rx="4" fill="${d.v >= 0 ? win : loss}"/>` : ""}
        <text x="${W}" y="${y + 12}" text-anchor="end" font-size="12" font-weight="600" fill="${text}" class="num">${esc((opts.fmt || compact)(d.v))}</text>
        <rect class="hit" x="0" y="${i * row}" width="${W}" height="${row}" fill="transparent"/></g>`;
    }).join("");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(opts.label || "Bar chart")}">${lo < 0 && hi > 0 ? `<line x1="${x0}" x2="${x0}" y1="0" y2="${H}" stroke="${axis}" opacity=".5"/>` : ""}${marks}</svg>`;
    hoverBars(el, W, items, (i) => ({ x: Math.max(X(items[i].v), x0), y: i * row + 6 }));
  }

  function hoverBars(el, W, items, pos) {
    const svg = el.querySelector("svg"), tip = tipEl(el);
    let cur = -1;
    const show = (i) => {
      cur = i; const s = el.clientWidth / W, p = pos(i);
      svg.querySelectorAll("g[data-i]").forEach((g) => { g.style.opacity = +g.dataset.i === i ? "1" : ".45"; });
      placeTip(el, tip, p.x * s, p.y * s, items[i].tip);
    };
    const hide = () => { cur = -1; svg.querySelectorAll("g[data-i]").forEach((g) => { g.style.opacity = ""; }); tip.classList.remove("on"); };
    svg.addEventListener("pointerover", (ev) => { const g = ev.target.closest("g[data-i]"); if (g) show(+g.dataset.i); });
    svg.addEventListener("pointerleave", hide);
    svg.addEventListener("blur", hide);
    svg.addEventListener("keydown", (ev) => {
      if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(ev.key)) {
        ev.preventDefault();
        const d = ev.key === "ArrowRight" || ev.key === "ArrowDown" ? 1 : -1;
        show(Math.max(0, Math.min(items.length - 1, cur < 0 ? 0 : cur + d)));
      }
      if (ev.key === "Escape") hide();
    });
  }

  /* ---------- sparkline (decorative, values are in the tile) ---------- */
  function spark(el, values, color) {
    if (!values || values.length < 2) { el.innerHTML = ""; return; }
    const W = 200, H = 30, min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
    const d = values.map((v, i) => (i ? "L" : "M") + ((i / (values.length - 1)) * W).toFixed(1) + " " + (H - 3 - ((v - min) / span) * (H - 6)).toFixed(1)).join(" ");
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true" style="width:100%;height:100%"><path d="${d}" fill="none" stroke="${color || css("--accent")}" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
  }

  return { area, bars, hbars, spark, compact, css };
})();
