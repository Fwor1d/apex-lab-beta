import { matchLayout } from "./data/layout-matcher.js";

let pending;
async function read(path) {
  const response = await fetch(new URL(path, import.meta.url), {
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error("ATLAS_HTTP");
  return response;
}
function catalog() {
  pending ??= read("./atlas/catalog.json")
    .then((r) => r.json())
    .catch((e) => {
      pending = null;
      throw e;
    });
  return pending;
}
export async function outline(layout) {
  if (
    !/^(atlas|engine\/apps\/browser-telemetry\/data\/atlas)\/[a-z0-9-]+\.geojson$/.test(
      layout.file,
    )
  )
    throw Error("ATLAS_PATH");
  const response = await read("./" + layout.file);
  const bytes = await response.arrayBuffer();
  if (crypto.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hex = Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join(
      "",
    );
    if (hex !== layout.sha256) throw Error("ATLAS_INTEGRITY");
  }
  const feature = JSON.parse(new TextDecoder().decode(bytes));
  const points = feature.geometry?.coordinates;
  if (
    feature.geometry?.type !== "LineString" ||
    !Array.isArray(points) ||
    points.length !== layout.vertices ||
    points.length < 20 ||
    points.length > 10000 ||
    points.some(
      (p) =>
        p.length !== 2 ||
        !p.every(Number.isFinite) ||
        Math.abs(p[0]) > 180 ||
        Math.abs(p[1]) > 90,
    ) ||
    points[0].some((x, i) => x !== points.at(-1)[i])
  )
    throw Error("ATLAS_SHAPE");
  const [lon, lat] = points[0],
    k = Math.cos((lat * Math.PI) / 180);
  const xs = points.map((p) => (p[0] - lon) * k),
    ys = points.map((p) => lat - p[1]);
  const x = Math.min(...xs),
    y = Math.min(...ys),
    w = Math.max(...xs) - x,
    h = Math.max(...ys) - y;
  const scale = 1000 / Math.max(w, h);
  if (!(w > 0 && h > 0)) throw Error("ATLAS_EXTENT");
  return {
    d: points
      .map(
        (_, i) =>
          `${i ? "L" : "M"}${((xs[i] - x - w / 2) * scale).toFixed(3)},${((ys[i] - y - h / 2) * scale).toFixed(3)}`,
      )
      .join(" "),
    w: w * scale,
    h: h * scale,
  };
}

export function referenceHTML(inline = false) {
  const host =
    '<div class="track-reference" data-reference><p role="status">Загружаем каталог…</p></div>';
  return inline
    ? `<details class="recording-reference"><summary>Справочная карта <span data-reference-summary></span></summary>${host}</details>`
    : host;
}

const controls = `<div class="reference-picker">
  <label class="field"><span>Трасса</span><select id="atlas-track"></select></label>
  <label class="field"><span>Конфигурация</span><select id="atlas-layout"></select></label>
  <p data-recognition></p>
  <button type="button" data-automatic>По данным записи</button>
  <p data-atlas-count></p>
  </div>
  <section class="reference-map panel">
    <div class="reference-heading"><div><span class="eyebrow">СПРАВОЧНЫЙ КОНТУР</span><h2 data-title></h2></div><strong data-length></strong></div>
    <div class="reference-scene">
      <svg id="atlas-canvas" tabindex="0" role="img" aria-label="Контур трассы" hidden>
        <path class="reference-road"/><path class="reference-line"/>
      </svg>
      <p role="status" data-map-status></p>
    </div>
    <div class="reference-tools">
      <button type="button" data-zoom="out" aria-label="Отдалить контур">−</button>
      <output>1×</output>
      <button type="button" data-zoom="in" aria-label="Приблизить контур">+</button>
      <button type="button" data-zoom="fit">Вписать</button>
    </div>
    <p data-layout-name></p>
    <p>Длина рассчитана по контуру. Записанные траектории и линия старта на него не нанесены.</p>
    <div class="reference-links"><a href="./atlas/NOTICE.txt">© OpenStreetMap contributors · ODbL 1.0</a><a data-download download>GeoJSON</a></div>
  </section>`;

function camera(host) {
  const svg = host.querySelector("svg"),
    out = host.querySelector("output");
  const zooms = host.querySelectorAll("[data-zoom]");
  let shape,
    cx = 0,
    cy = 0,
    scale = 1,
    drag;
  function paint() {
    const { width, height } = svg.getBoundingClientRect();
    if (!shape || !width || !height) return;
    const unit = (Math.max(shape.w / width, shape.h / height) * 1.14) / scale;
    const w = width * unit,
      h = height * unit;
    cx = Math.min(shape.w / 2, Math.max(-shape.w / 2, cx));
    cy = Math.min(shape.h / 2, Math.max(-shape.h / 2, cy));
    svg.setAttribute("viewBox", [cx - w / 2, cy - h / 2, w, h].join(" "));
    out.value = Number(scale.toFixed(1)) + "×";
    zooms[0].disabled = scale <= 1;
    zooms[1].disabled = scale >= 8;
  }
  function change(action) {
    scale =
      action === "fit"
        ? 1
        : Math.max(1, Math.min(8, scale * (action === "in" ? 1.5 : 1 / 1.5)));
    svg.toggleAttribute("data-zoomed", scale > 1);
    if (scale === 1) cx = cy = 0;
    paint();
  }
  for (const btn of zooms) btn.onclick = () => change(btn.dataset.zoom);
  svg.onkeydown = (e) => {
    const action = { "+": "in", "=": "in", "-": "out", Home: "fit", 0: "fit" }[
      e.key
    ];
    if (action) {
      e.preventDefault();
      change(action);
    } else if (e.key.startsWith("Arrow") && scale > 1) {
      e.preventDefault();
      cx +=
        (({ ArrowRight: 1, ArrowLeft: -1 }[e.key] || 0) *
          svg.viewBox.baseVal.width) /
        8;
      cy +=
        (({ ArrowDown: 1, ArrowUp: -1 }[e.key] || 0) *
          svg.viewBox.baseVal.height) /
        8;
      paint();
    }
  };
  svg.onpointerdown = (e) => {
    if (scale <= 1 || e.button !== 0 || !e.isPrimary) return;
    svg.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cx, cy };
  };
  svg.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    const unit = svg.viewBox.baseVal.width / svg.getBoundingClientRect().width;
    cx = drag.cx - (e.clientX - drag.x) * unit;
    cy = drag.cy - (e.clientY - drag.y) * unit;
    paint();
  };
  svg.onlostpointercapture = () => {
    drag = null;
  };
  const observer = new ResizeObserver(paint);
  observer.observe(svg);
  return {
    set(next) {
      shape = next;
      drag = null;
      svg.toggleAttribute("hidden", !shape);
      for (const path of svg.querySelectorAll("path"))
        path.setAttribute("d", shape?.d || "");
      host.querySelector(".reference-tools").hidden = !shape;
      change("fit");
    },
    destroy() {
      observer.disconnect();
    },
  };
}

export function mountReference(root, store) {
  const host = root.querySelector("[data-reference]");
  if (!host) return;
  const { source, state } = store;
  const recording = source.descriptor.mode === "real";
  const details = host.closest("details");
  let view,
    disposed = false,
    generation = 0;
  const current = () =>
    !disposed && host.isConnected && source === store.source;
  async function init() {
    const { tracks, version } = await catalog();
    if (!current()) return;
    host.innerHTML = controls;
    const find = (s) => host.querySelector(s);
    const track = find("#atlas-track"),
      layout = find("#atlas-layout");
    const auto = recording
      ? matchLayout(tracks, source.descriptor.metadata)
      : {};
    const summary = details?.querySelector("[data-reference-summary]");
    const reset = find("[data-automatic]");
    const status = find("[data-map-status]");
    const link = find("[data-download]");
    const diagram = find("svg");
    view = camera(host);
    const count = tracks.reduce((n, t) => n + t.layouts.length, 0);
    find("[data-atlas-count]").textContent =
      `Трассы — ${tracks.length} · Конфигурации — ${count} · LMU ${version}`;
    track.add(new Option("Выберите трассу", ""));
    for (const t of tracks) track.add(new Option(t.name, t.id));
    const defaultTrack = tracks.find((t) => t.id === "sebring");
    function selection() {
      const saved = state.atlasSelection;
      const t = saved
        ? tracks.find((t) => t.id === saved.track)
        : recording
          ? auto.track
          : defaultTrack;
      const l = saved
        ? t?.layouts.find((l) => l.id === saved.layout)
        : recording
          ? auto.layout
          : t.layouts[0];
      return { t, l };
    }
    function refresh() {
      const request = ++generation;
      const { t, l } = selection();
      track.value = t?.id || "";
      layout.replaceChildren(new Option("Уточните конфигурацию", ""));
      for (const item of t?.layouts || [])
        layout.add(new Option(item.name, item.id));
      layout.value = l?.id || "";
      layout.disabled = !t;
      reset.hidden = !recording || !state.atlasSelection;
      const origin = state.atlasSelection
        ? "Выбрано вручную"
        : auto.layout
          ? "По названию в записи"
          : "Нужно уточнение";
      find("[data-recognition]").textContent = recording
        ? origin
        : "Выберите доступную конфигурацию.";
      const title = l
        ? t.name + " · " + l.name
        : t?.name || "Трасса не выбрана";
      if (summary) summary.textContent = l ? title : "Уточнить конфигурацию";
      find("[data-title]").textContent = title;
      find("[data-layout-name]").textContent = l ? "LMU · " + l.lmu : "";
      find("[data-length]").textContent = "";
      link.hidden = true;
      link.removeAttribute("href");
      view.set(null);
      delete host.dataset.layoutId;
      status.hidden = false;
      status.textContent = l
        ? "Загружаем контур…"
        : "Выберите трассу и конфигурацию для просмотра.";
      if (!l || (details && !details.open)) return;
      outline(l)
        .then((shape) => {
          if (!current() || request !== generation) return;
          status.hidden = true;
          view.set(shape);
          diagram.setAttribute(
            "aria-label",
            title +
              ". Стрелки перемещают карту при увеличении, плюс и минус меняют масштаб, Home вписывает контур.",
          );
          link.href = "./" + l.file;
          link.hidden = false;
          find("[data-length]").textContent =
            "≈ " + l.metres.toLocaleString("ru-RU") + " м";
          host.dataset.layoutId = l.id;
        })
        .catch(() => {
          if (current() && request === generation)
            status.textContent =
              "Контур не прошёл проверку или недоступен. Выберите конфигурацию повторно.";
        });
    }
    track.onchange = () => {
      const t = tracks.find((t) => t.id === track.value);
      state.atlasSelection = {
        track: track.value,
        layout:
          t && (!recording || t.layouts.length === 1) ? t.layouts[0].id : null,
      };
      refresh();
    };
    layout.onchange = () => {
      state.atlasSelection = { track: track.value, layout: layout.value };
      refresh();
    };
    reset.onclick = () => {
      state.atlasSelection = null;
      refresh();
    };
    if (details) {
      details.open = state.referenceOpen;
      details.ontoggle = () => {
        if (!current()) return;
        if (state.referenceOpen !== details.open)
          state.referenceOpen = details.open;
        if (details.open && !host.dataset.layoutId) refresh();
      };
    }
    if (details) {
      const full = document.createElement("a");
      full.href = "#atlas";
      full.textContent = "Открыть в атласе";
      find(".reference-picker").append(full);
    }
    refresh();
  }
  init().catch(() => {
    if (current())
      host.textContent = "Каталог недоступен. Телеметрия сохранена.";
  });
  return {
    destroy() {
      disposed = true;
      view?.destroy();
    },
  };
}

// Use only catalog labels in a saved report, never arbitrary imported text.
export async function referenceLabel(state) {
  const { tracks } = await catalog();
  const saved = state.atlasSelection;
  const track = saved && tracks.find((t) => t.id === saved.track);
  const layout = saved
    ? track?.layouts.find((l) => l.id === saved.layout)
    : matchLayout(tracks, state.source.metadata).layout;
  return layout ? layout.lmu + (saved ? " · выбрано вручную" : " · по данным записи") : "";
}
