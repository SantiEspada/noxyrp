const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usd = (n) => `${n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 3 : 2 })} $`;
const TABS = { storyboard: "Storyboard", fichas: "Fichas", continuidad: "Continuidad", comparar: "Comparar" };
let state = null, open = null, timer;

async function api(path, body, method = "POST") {
  const r = await fetch(`/api/${path}`, { method, headers: body instanceof FormData ? {} : { "content-type": "application/json" }, body: body instanceof FormData ? body : JSON.stringify(body ?? {}) });
  const j = await r.json();
  if (!r.ok) showJob({ title: "No se pudo hacer", error: j.error, log: [], done: true });
  else await refresh();
}
async function refresh() {
  const before = state && JSON.stringify(state.project);
  state = await (await fetch("/api/project")).json();
  // No se redibuja mientras alguien escribe, para no borrarle el texto.
  const typing = /TEXTAREA|INPUT/.test(document.activeElement?.tagName);
  if (JSON.stringify(state.project) !== before && !typing || !before) render(); else buttons();
  if (state.job) showJob(state.job);
  clearTimeout(timer);
  if (state.job && !state.job.done) timer = setTimeout(refresh, 1500);
}
const busy = () => !!state.job && !state.job.done;
function showJob(j) {
  const el = $("#job"); el.hidden = j.done && !j.error; el.className = j.error ? "error" : "";
  el.textContent = j.error ? `${j.title}: ${j.error}` : `${j.title}. ${j.log.at(-1) ?? ""}`;
}
const buttons = () => document.querySelectorAll("[data-job]").forEach((b) => { b.disabled = busy() || b.dataset.off === "1" });
const tab = () => (TABS[location.hash.slice(1)] ? location.hash.slice(1) : "storyboard");
const take = (n, mode = "full") => state.project.takes[n]?.find((t) => t.id === state.project.selected[mode][n]);
const fails = (t) => t.verdicts.filter((v) => v.result === "fallo");
const entity = (id) => state.project.script.entities.find((e) => e.id === id);
const badge = (t) => !t ? "" : fails(t).length ? `<span class="tag bad">${fails(t).length} aviso${fails(t).length > 1 ? "s" : ""}</span>` : `<span class="tag ok">Sin avisos</span>`;

function render() {
  const p = state.project;
  $("#title").textContent = p ? p.script.title : "Mini Pryxon";
  $("#tabs").innerHTML = p ? Object.entries(TABS).map(([k, v]) => `<button data-tab="${k}" ${tab() === k ? 'aria-current="page"' : ""}>${v}</button>`).join("") : "";
  $("#tools").innerHTML = p ? `<span>Gastado: <b>${usd(state.usd)}</b></span><select id="engine" aria-label="Motor de imagen">${state.engines.map((e) => `<option value="${e.id}" ${e.id === p.engine ? "selected" : ""}>${esc(e.label)}</option>`).join("")}</select><label class="file">Otro guion<input type="file" id="pdf" accept="application/pdf" hidden></label>` : "";
  $("#main").innerHTML = p ? { storyboard, fichas, continuidad, comparar }[tab()]() : `<div class="empty"><h2>Sube el guion y saca el storyboard</h2><p>PDF con texto, una escena.</p><label class="file">Elegir PDF<input type="file" id="pdf" accept="application/pdf" hidden></label></div>`;
  if (open) detail(open);
  buttons();
}

function storyboard() {
  const { script, refsApproved } = state.project, any = script.shots.some((s) => take(s.number)), stale = state.staleShots;
  return `<h2>${esc(script.sequence)}</h2><div class="bar">
    <button class="main" data-job data-do="shots" data-off="${refsApproved ? 0 : 1}">${any ? "Generar todo de nuevo" : "Generar storyboard"}</button>
    ${stale.length ? `<button data-job data-do="refresh">Actualizar ${stale.length} plano${stale.length > 1 ? "s" : ""} con los cambios</button>` : ""}
    ${any ? `<button data-do="print">Exportar PDF</button>` : ""}
    ${refsApproved ? "" : `<span>Primero revisa y aprueba las <a href="#fichas">fichas</a>.</span>`}</div>
  <div class="board">${script.shots.map((s) => { const t = take(s.number); return `<article>
    ${t ? `<button class="frame" data-open="${s.number}" aria-label="Abrir plano ${s.number}"><img src="/img/${t.file}" alt="Plano ${s.number}: ${esc(s.action)}"></button>` : `<div class="frame"></div>`}
    <div class="cap"><h3>${s.number}. ${esc(s.type)}</h3><span class="no-print">${stale.includes(s.number) ? `<span class="tag stale">Desfasado</span> ` : ""}${badge(t)}</span></div>
    <p>${esc(s.action)}</p><p class="mute">${esc(s.camera.description)}<br>Luz: ${esc(s.light)}</p></article>` }).join("")}</div>`;
}

function fichas() {
  const { refs, refsApproved, script } = state.project, stale = state.staleRefs;
  return `<h2>Todo lo que tiene que mantenerse igual</h2><p>Los planos se generan a partir de estas imágenes. Si cambias una descripción, solo se rehará lo que depende de ella.</p><div class="bar">
    <button ${stale.length ? 'class="main"' : ""} data-job data-do="refs" data-off="${stale.length ? 0 : 1}">${stale.length ? `Generar ${stale.length} ficha${stale.length > 1 ? "s" : ""}` : "Fichas al día"}</button>
    <button ${!stale.length && !refsApproved ? 'class="main"' : ""} data-job data-do="approve" data-off="${stale.length || refsApproved ? 1 : 0}">${refsApproved ? "Fichas aprobadas" : "Aprobar fichas"}</button></div>
  <div class="cards">${state.specs.map((s) => { const e = entity(s.entityId), r = refs[s.id], implied = script.implied.filter((i) => i.entityId === e.id); return `<article>
    ${r ? `<img src="/img/${r.file}" alt="${esc(s.label)}">` : `<div class="frame"></div>`}
    <div class="cap"><h3>${esc(e.name)}${s.id.includes("@") ? `, vista ${esc(s.id.split("@")[1])}` : ""}</h3>${stale.includes(s.id) ? `<span class="tag stale">${r ? "Desfasada" : "Pendiente"}</span>` : ""}</div>
    <textarea data-entity="${esc(e.id)}" aria-label="Descripción de ${esc(e.name)}">${esc(e.description)}</textarea>
    ${implied.map((i) => `<p class="mute"><b>Deducido del plano ${script.shots.find((x) => x.sourceText.includes(i.evidence))?.number ?? i.shot}:</b> ${esc(i.detail)} «${esc(i.evidence)}»</p>`).join("")}
    <div class="bar"><button data-save="${esc(e.id)}">Guardar</button>${r ? `<button data-job data-ref="${esc(s.id)}">Otra versión</button>` : ""}</div></article>` }).join("")}</div>`;
}

function continuidad() {
  const { script } = state.project, things = script.entities.filter((e) => e.kind !== "location");
  return `<h2>Qué es verdad en cada plano</h2><p>Cada estado se arrastra hasta que otro plano lo cambia. De esta tabla salen el prompt y las preguntas del revisor. En rosa, los cambios. Pulsa un estado para corregirlo.</p>
  <div class="scroll"><table><thead><tr><th>Elemento</th>${state.facts.map((f) => `<th>Plano ${f.number}</th>`).join("")}</tr></thead><tbody>${things.map((e) => `<tr><th>${esc(e.name)}</th>${state.facts.map((f) => {
    const s = f.state[e.id], seen = f.visible.includes(e.id), back = f.background.includes(e.id);
    return `<td class="${s.state && s.since === f.number && f.number > 1 ? "change" : seen || back ? "" : "off"}">${script.events.some((x) => x.shot === f.number && x.entityId === e.id) ? `<button class="state" data-state="${esc(e.id)}" data-n="${f.number}">${esc(s.state ?? "Sin describir")}</button>` : esc(s.state ?? "Sin cambios")}<br><span class="mute">${s.hidden ? "No está a la vista" : seen ? "En cuadro" : back ? "Al fondo, según la planta" : "Fuera de cuadro"}</span></td>` }).join("")}</tr>`).join("")}</tbody></table></div>
  <h2 style="margin-top:36px">Planta de cámara</h2><p>Arrastra la cámara (azul) o su punto de mira. Los lados y las miradas se recalculan, y el plano queda marcado como desfasado.</p>
  <div class="plans">${script.shots.map(plan).join("")}</div>`;
}

const HALF = { wide: .6, medium: .4, close: .25 };
function bounds() {
  const pts = [...state.project.script.shots.flatMap((s) => [s.camera.position, s.camera.lookAt]), ...state.project.script.events.map((e) => e.position).filter(Boolean)];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), m = 3;
  return { x: Math.min(...xs) - m, y: Math.min(...ys) - m, w: Math.max(...xs) - Math.min(...xs) + 2 * m, h: Math.max(...ys) - Math.min(...ys) + 2 * m };
}
function plan(s) {
  const b = bounds(), f = state.facts.find((x) => x.number === s.number), u = b.h / 40, c = s.camera.position, l = s.camera.lookAt, a = Math.atan2(l.y - c.y, l.x - c.x), r = b.h / 3;
  const ray = (k) => `${c.x + Math.cos(a + k) * r} ${c.y + Math.sin(a + k) * r}`;
  const things = state.project.script.entities.filter((e) => e.kind !== "location" && f.state[e.id].position && !f.state[e.id].hidden && (e.kind === "character" || e.landmark));
  return `<article><h3>${s.number}. ${esc(s.type)}</h3><svg viewBox="${b.x} ${b.y} ${b.w} ${b.h}" data-plan="${s.number}">
    ${things.map((e) => { const p = f.state[e.id].position, col = e.kind === "character" ? "#a80f28" : "#66555c"; return `<rect x="${p.x - Math.max(e.span.x, u) / 2}" y="${p.y - Math.max(e.span.y, u) / 2}" width="${Math.max(e.span.x, u)}" height="${Math.max(e.span.y, u)}" fill="${col}" opacity=".75"/><text x="${p.x + u}" y="${p.y + (e.fixed ? -u : u * 1.6)}" font-size="${u * 1.5}" fill="#1d1418">${esc(e.name)}</text>` }).join("")}
    ${s.camera.overhead ? "" : `<path d="M${c.x} ${c.y}L${ray(-HALF[s.size])}L${ray(HALF[s.size])}Z" fill="#1c3fd0" opacity=".2"/>`}
    <circle class="cam" data-h="lookAt" cx="${l.x}" cy="${l.y}" r="${u * .8}" fill="none" stroke="#1c3fd0" stroke-width="${u * .3}" pointer-events="all"/><circle class="cam" data-h="position" cx="${c.x}" cy="${c.y}" r="${u}" fill="#1c3fd0"/></svg>
    <p class="mute">${s.camera.overhead ? "Cenital: no hay lados que calcular." : esc(f.staging.join(". "))}</p>${f.warnings.map((w) => `<p class="tag bad" style="white-space:normal">${esc(w)}</p>`).join("")}</article>`;
}

function comparar() {
  const { script } = state.project, has = script.shots.some((s) => take(s.number, "basic"));
  const count = (m) => script.shots.reduce((a, s) => a + (take(s.number, m) ? fails(take(s.number, m)).length : 0), 0);
  return `<h2>¿Sirve de algo el libro de continuidad?</h2><p>Mismo guion, mismas fichas y mismo motor. A la izquierda, solo fichas y texto del guion. A la derecha, con libro, planta y revisor.</p>
  <div class="bar"><button data-job data-do="basic" data-off="${state.project.refsApproved ? 0 : 1}">${has ? "Repetir contraste" : "Generar contraste"}</button>${has ? `<span>Avisos del revisor: <b>${count("basic")}</b> frente a <b>${count("full")}</b></span>` : ""}</div>
  ${has ? script.shots.map((s) => `<h3>${s.number}. ${esc(s.type)}</h3><div class="pair">${["basic", "full"].map((m) => { const t = take(s.number, m); return t ? `<div><img src="/img/${t.file}" alt="">${badge(t)}${fails(t).map((v) => `<p class="mute">${esc(v.reason)}</p>`).join("")}</div>` : "<div></div>" }).join("")}</div>`).join("") : ""}`;
}

function detail(n) {
  const s = state.project.script.shots.find((x) => x.number === n), t = take(n), all = (state.project.takes[n] ?? []).filter((x) => x.mode === "full"), d = $("#shot");
  if (!t) return;
  const order = { fallo: 0, no_visible: 2, ok: 1 }, label = { fallo: "Falla", ok: "Bien", no_visible: "No se ve" };
  d.innerHTML = `<div class="cap"><h2>${n}. ${esc(s.type)}</h2><button data-do="close">Cerrar</button></div><div class="detail"><div><img src="/img/${t.file}" alt="${esc(s.action)}">
    <div class="takes">${all.map((x) => `<button data-take="${x.id}" aria-pressed="${x.id === t.id}"><img src="/img/${x.file}" alt=""><span>${esc(x.kind)}, ${fails(x).length} avisos</span></button>`).join("")}</div>
    <div class="bar"><input type="text" id="note" placeholder="Nota de dirección: más cerrado, que baje la mirada…" aria-label="Nota de dirección"><button class="main" data-job data-do="note">Aplicar nota</button><button data-job data-do="again">Otra toma desde cero</button>${state.staleShots.includes(n) ? `<button data-job data-do="accept">Sigue valiendo</button><span class="tag stale">Algo de lo que depende ha cambiado</span>` : ""}</div>
    <details><summary>Prompt y coste</summary><p class="mute">${esc(t.engine)} · ${usd(t.usd)} esta toma, ${usd(all.reduce((a, x) => a + x.usd, 0))} el plano · ${t.seconds} s</p><pre>${esc(t.prompt)}</pre></details></div>
    <div><h3>Revisión de continuidad</h3><ul class="checks">${[...t.verdicts].sort((a, b) => order[a.result] - order[b.result]).map((v) => `<li><span class="tag ${v.result === "fallo" ? "bad" : v.result === "ok" ? "ok" : ""}">${label[v.result]}</span> ${esc(v.question)}<br><span class="mute">${esc(v.reason)}</span></li>`).join("")}</ul></div></div>`;
  if (!d.open) d.showModal();
  buttons();
}

const DO = {
  shots: () => api("shots", { mode: "full" }), basic: () => api("shots", { mode: "basic" }), refresh: () => api("shots/refresh"),
  refs: () => api("refs", {}), approve: () => api("refs/approve"), print: () => window.print(), close: () => $("#shot").close(),
  accept: () => api(`shots/${open}/accept`),
  again: () => api(`shots/${open}`, {}),
  note: () => { const el = $("#note"), note = el.value.trim(); if (!note) return el.focus(); el.blur(); el.value = ""; return api(`shots/${open}`, { note }) },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const d = b.dataset;
  if (d.tab) location.hash = d.tab;
  else if (d.do) DO[d.do]();
  else if (d.open) detail(open = Number(d.open));
  else if (d.take) api(`shots/${open}/select`, { take: d.take });
  else if (d.state) {
    const box = Object.assign(document.createElement("textarea"), { value: b.textContent });
    box.setAttribute("aria-label", "Estado en este plano");
    box.onblur = () => { if (box.value === b.textContent) box.replaceWith(b); else api(`shots/${d.n}/state/${d.state}`, { state: box.value }, "PATCH") };
    b.replaceWith(box); box.focus();
  }
  else if (d.ref) api("refs", { ids: [d.ref] });
  else if (d.save) { document.activeElement.blur(); api(`entities/${d.save}`, { description: b.closest("article").querySelector("textarea").value }, "PATCH") }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "engine") api("engine", { id: e.target.value });
  if (e.target.id === "pdf" && e.target.files[0]) { const f = new FormData(); f.set("pdf", e.target.files[0]); e.target.blur(); api("ingest", f) }
});
$("#shot").addEventListener("close", () => { open = null });
addEventListener("hashchange", render);

/* Arrastrar cámara en planta */
document.addEventListener("pointerdown", (e) => {
  const h = e.target.dataset?.h; if (!h) return;
  const svg = e.target.closest("svg"), shot = state.project.script.shots.find((s) => s.number === Number(svg.dataset.plan));
  const camera = structuredClone(shot.camera);
  const move = (ev) => { const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse()); camera[h] = { x: +p.x.toFixed(1), y: +p.y.toFixed(1) }; e.target.setAttribute("cx", camera[h].x); e.target.setAttribute("cy", camera[h].y) };
  const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); api(`shots/${shot.number}/camera`, camera, "PATCH") };
  addEventListener("pointermove", move); addEventListener("pointerup", up);
});
refresh();
