// rbxlarp (home-screen web app). Standalone and cosmetic: it does not touch roblox.com or any account.
// It runs on its own site, so browsers block reading Roblox's JSON APIs from it. Things that work
// regardless: <img> thumbnails and avatar images. Things that may be blocked: item lookup and 3D
// (see "API host" in Settings).
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KEY = "rbxlarp:pwa";
const D = { robux: 1000000, verified: true, name: "Player", userId: "", host: "roblox.com", owned: {}, worn: {}, shop: {} };
let S = { ...D };
try { S = { ...D, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch {}
const save = () => localStorage.setItem(KEY, JSON.stringify(S));
let tab = "profile";
const scenes = {};

const TYPES = ["Hat", "Hair Accessory", "Face Accessory", "Neck Accessory", "Shoulder Accessory", "Front Accessory", "Back Accessory", "Waist Accessory", "Shirt", "Pants", "T-Shirt", "Other"];
const SLOT = t => /^hat$/i.test(t) ? "hat" : /hair/i.test(t) ? "hair" : /face acc/i.test(t) ? "face" : /neck/i.test(t) ? "neck" :
  /shoulder/i.test(t) ? "shoulder" : /front/i.test(t) ? "front" : /back/i.test(t) ? "back" : /waist/i.test(t) ? "waist" : null;
const BADGE = `<svg viewBox="0 0 24 24" width="20" height="20" aria-label="Verified"><circle cx="12" cy="12" r="11" fill="#0066ff"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const R = n => `R$ ${Number(n).toLocaleString()}`;
// <img>-loadable endpoints (no CORS needed):
const thumbUrl = id => `https://www.roblox.com/asset-thumbnail/image?assetId=${id}&width=420&height=420&format=png`;
const avatarUrl = id => `https://www.roblox.com/avatar-thumbnail/image?userId=${id}&width=420&height=420&format=png`;
const J = async (u, opt) => { const r = await fetch(u, { credentials: "omit", ...opt }); if (!r.ok) throw new Error(r.status); return r.json(); };

// ---------- modal ----------
function modal({ title, body, buttons, foot }) {
  const m = $("#modal");
  m.innerHTML = `<div class="back"><div class="box"><h3>${esc(title)}</h3><div>${body}</div><div class="btns"></div>${foot ? `<div class="foot">${foot}</div>` : ""}</div></div>`;
  const row = m.querySelector(".btns");
  buttons.forEach(b => { const e = document.createElement("button"); e.className = "btn" + (b.primary ? "" : " sec"); e.textContent = b.text; e.onclick = () => b.onClick(e); row.appendChild(e); });
  m.querySelector(".back").onclick = e => { if (e.target.classList.contains("back")) closeModal(); };
}
const closeModal = () => { $("#modal").innerHTML = ""; };
const thumbImg = o => `<img class="thumb" src="${esc(o.thumb || "")}" alt="">`;

// ---------- purchase flow (rebuilt confirm + complete popups; never blocks on funds) ----------
function buy(id) {
  const o = S.shop[id]; if (!o || S.owned[id]) return;
  const after = Math.max(0, S.robux - o.price);
  modal({
    title: o.price > 0 ? "Buy Item" : "Get Item",
    body: `${thumbImg(o)}<p>Would you like to ${o.price > 0 ? "buy" : "get"} the ${esc(o.type)} <b>${esc(o.name)}</b> from <b>${esc(o.creator || "Roblox")}</b> ${o.price > 0 ? `for <b>${R(o.price)}</b>` : "for free"}?</p>`,
    foot: `Your balance after this transaction will be ${R(after)}`,
    buttons: [
      { text: o.price > 0 ? "Buy Now" : "Get Now", primary: true, onClick: b => { b.disabled = true; b.textContent = "…"; setTimeout(() => done(id), 600); } },
      { text: "Cancel", onClick: closeModal }
    ]
  });
}
function done(id) {
  const o = S.shop[id];
  S.robux = Math.max(0, S.robux - o.price);
  S.owned[id] = { ...o };
  save();
  modal({
    title: "Purchase Complete!",
    body: `${thumbImg(o)}<p>You have successfully purchased the ${esc(o.type)} <b>${esc(o.name)}</b> from <b>${esc(o.creator || "Roblox")}</b> for <b>${R(o.price)}</b>.</p>`,
    foot: `Your balance is now ${R(S.robux)}`,
    buttons: [
      { text: "Customize", primary: true, onClick: () => { closeModal(); go("items"); } },
      { text: "Continue", onClick: () => { closeModal(); go(tab); } }
    ]
  });
}

// ---------- views ----------
const main = $("#main");
function go(t) {
  tab = t;
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  ({ profile: viewProfile, shop: viewShop, items: viewItems, settings: viewSettings })[t]();
  window.scrollTo(0, 0);
}
document.querySelectorAll("#tabs button").forEach(b => b.onclick = () => go(b.dataset.tab));

function viewProfile() {
  const worn = Object.keys(S.worn).filter(i => S.worn[i] && S.owned[i]);
  main.innerHTML = `<div class="avatar-box" id="avbox"></div>
    <h2>${esc(S.name)}${S.verified ? BADGE : ""}</h2><div class="robux">${R(S.robux)}</div>
    <div class="chips">${worn.map(i => `<span class="chip">${esc(S.owned[i].name)}</span>`).join("")}</div>
    <p class="note" id="avnote"></p>`;
  mountAvatar(worn);
}
async function mountAvatar(worn) {
  const box = $("#avbox");
  if (!S.userId) { box.innerHTML = `<div class="ph">Set your Roblox user ID in Settings to show your avatar.</div>`; return; }
  const img = new Image(); img.alt = ""; img.src = avatarUrl(S.userId); box.appendChild(img);
  const acc = worn.filter(i => S.owned[i].id && SLOT(S.owned[i].type));
  if (!acc.length) return;
  const sig = S.userId + "|" + S.host + "|" + acc.join(",");
  try {
    LA.setHost(S.host);
    $("#avnote").textContent = "Loading 3D…";
    const scene = scenes[sig] || (scenes[sig] = await LA.buildScene(S.userId, acc.map(i => ({ id: S.owned[i].id, slot: SLOT(S.owned[i].type) }))));
    if (!box.isConnected) return;
    const cv = document.createElement("canvas"), r = box.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    box.innerHTML = ""; box.appendChild(cv); LA.attachOrbit(cv, () => scene);
    $("#avnote").textContent = "Drag to rotate, pinch/scroll to zoom. Accessory placement is approximate.";
  } catch (e) {
    delete scenes[sig];
    if ($("#avnote")) $("#avnote").textContent = "3D unavailable: Roblox likely blocks this site from reading its 3D data. You can try an API host in Settings. Showing your 2D avatar.";
  }
}

function viewShop() {
  const ids = Object.keys(S.shop).reverse();
  main.innerHTML = `<div class="row"><h2 style="flex:1">Shop</h2><button class="btn" id="add">Add item</button></div>
    <p class="note">Add the items you want to "buy". Buying is fake and local; nothing is purchased.</p>
    <div class="grid">${ids.map(id => { const o = S.shop[id], own = !!S.owned[id]; return `<div class="card">
      <img class="th" src="${esc(o.thumb || "")}" alt=""><div class="meta"><b>${esc(o.name)}</b>${R(o.price)}</div>
      <button class="btn ${own ? "sec" : ""}" data-buy="${esc(id)}" ${own ? "disabled" : ""}>${own ? "Owned" : "Get"}</button></div>`; }).join("")}</div>`;
  $("#add").onclick = addItemForm;
  main.querySelectorAll("[data-buy]").forEach(b => b.onclick = () => buy(b.dataset.buy));
}
function addItemForm() {
  modal({
    title: "Add item",
    body: `<label>Item ID or catalog link (optional)</label><input type="text" id="f-id" placeholder="1029025 or roblox.com/catalog/1029025/...">
      <button class="btn sec" id="f-look" style="margin-top:8px">Try to auto-fill</button> <span class="note" id="f-msg"></span>
      <label>Name</label><input type="text" id="f-name"><label>Price (Robux)</label><input type="number" id="f-price" min="0" value="0">
      <label>Type</label><select id="f-type">${TYPES.map(t => `<option>${t}</option>`).join("")}</select>
      <label>Image (optional; uses the item ID's thumbnail if empty)</label><input type="file" id="f-img" accept="image/*">`,
    buttons: [{ text: "Save", primary: true, onClick: saveItem }, { text: "Cancel", onClick: closeModal }]
  });
  $("#f-look").onclick = async () => {
    const id = idFrom($("#f-id").value); if (!id) { $("#f-msg").textContent = "Enter an ID."; return; }
    $("#f-msg").textContent = "Looking up…";
    try {
      const d = await J(`https://economy.${S.host}/v2/assets/${id}/details`);
      $("#f-name").value = d.Name || ""; $("#f-price").value = d.PriceInRobux || 0;
      const T = { 8: "Hat", 41: "Hair Accessory", 42: "Face Accessory", 43: "Neck Accessory", 44: "Shoulder Accessory", 45: "Front Accessory", 46: "Back Accessory", 47: "Waist Accessory", 11: "Shirt", 12: "Pants", 2: "T-Shirt" }[d.AssetTypeId];
      if (T) $("#f-type").value = T; $("#f-msg").textContent = "Filled in.";
    } catch { $("#f-msg").textContent = "Blocked by Roblox. Type the name and price in."; }
  };
}
const idFrom = v => { const m = (v || "").match(/catalog\/(\d+)|^\s*(\d+)\s*$/); return m ? (m[1] || m[2]) : ""; };
async function saveItem() {
  const id = idFrom($("#f-id").value), name = $("#f-name").value.trim();
  if (!name) { $("#f-msg").textContent = "Give it a name."; return; }
  let thumb = id ? thumbUrl(id) : "";
  const f = $("#f-img").files[0];
  if (f) thumb = await new Promise(res => { // downscale uploads so they fit in localStorage
    const im = new Image(); im.onload = () => { const c = document.createElement("canvas"), k = Math.min(1, 256 / Math.max(im.width, im.height));
      c.width = im.width * k; c.height = im.height * k; c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); res(c.toDataURL("image/png")); };
    im.onerror = () => res(thumb); im.src = URL.createObjectURL(f);
  });
  const key = id || "c" + Date.now();
  S.shop[key] = { id, name, price: Math.max(0, parseInt($("#f-price").value || "0", 10) || 0), type: $("#f-type").value, creator: "Roblox", thumb };
  save(); closeModal(); go("shop");
}

function viewItems() {
  const ids = Object.keys(S.owned).reverse();
  main.innerHTML = `<h2>Items</h2><p class="note">Tap a thumbnail to wear it. Press and hold to remove.</p>
    <div class="grid">${ids.map(id => { const o = S.owned[id]; return `<div class="card ${S.worn[id] ? "worn" : ""}" data-id="${esc(id)}">
      <img class="th" src="${esc(o.thumb || "")}" alt=""><div class="meta"><b>${esc(o.name)}</b>${esc(o.type)}</div></div>`; }).join("") || `<p class="note">Nothing yet. Get something from the Shop.</p>`}</div>`;
  main.querySelectorAll(".card").forEach(c => {
    let t = null, held = false;
    c.onpointerdown = () => { held = false; t = setTimeout(() => { held = true; modal({ title: "Remove item?", body: `<p>${esc(S.owned[c.dataset.id].name)}</p>`,
      buttons: [{ text: "Remove", primary: true, onClick: () => { delete S.owned[c.dataset.id]; delete S.worn[c.dataset.id]; save(); closeModal(); viewItems(); } }, { text: "Cancel", onClick: closeModal }] }); }, 600); };
    c.onpointerup = c.onpointerleave = c.onpointercancel = () => clearTimeout(t);
    c.onclick = () => { if (held) return; S.worn[c.dataset.id] = !S.worn[c.dataset.id]; save(); c.classList.toggle("worn", !!S.worn[c.dataset.id]); };
  });
}

function viewSettings() {
  main.innerHTML = `<h2>Settings</h2>
    <label><input type="checkbox" id="s-ver" ${S.verified ? "checked" : ""}> Verified badge</label>
    <label>Robux balance</label><input type="number" id="s-rbx" min="0" value="${S.robux}">
    <label>Display name</label><input type="text" id="s-name" value="${esc(S.name)}">
    <label>Your Roblox user ID or username (for your avatar picture)</label><input type="text" id="s-uid" value="${esc(S.userId)}"><div class="note" id="s-umsg"></div>
    <label>API host (default roblox.com; only for 3D/item lookups)</label><input type="text" id="s-host" value="${esc(S.host)}">
    <p class="note">Roblox blocks other sites from reading its data, so 3D and auto-fill may fail on the default. A third-party proxy host can work but sees your requests, so only use one you trust.</p>
    <button class="btn sec" id="s-clear">Clear items</button>`;
  $("#s-ver").onchange = e => { S.verified = e.target.checked; save(); };
  $("#s-rbx").oninput = e => { S.robux = Math.max(0, parseInt(e.target.value || "0", 10) || 0); save(); };
  $("#s-name").oninput = e => { S.name = e.target.value; save(); };
  $("#s-host").onchange = e => { S.host = e.target.value.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "") || "roblox.com"; save(); };
  $("#s-clear").onclick = () => { S.owned = {}; S.worn = {}; save(); };
  $("#s-uid").onchange = async e => {
    const v = e.target.value.trim(); const msg = $("#s-umsg");
    if (/^\d+$/.test(v)) { S.userId = v; save(); msg.textContent = "Saved."; return; }
    if (!v) { S.userId = ""; save(); return; }
    msg.textContent = "Looking up username…";
    try {
      const d = await J(`https://users.${S.host}/v1/usernames/users`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ usernames: [v], excludeBannedUsers: true }) });
      if (!d.data?.[0]) throw new Error("none"); S.userId = String(d.data[0].id); save(); e.target.value = S.userId; msg.textContent = "Saved.";
    } catch { msg.textContent = "Couldn't look it up from here. Enter your numeric ID instead (it's in your profile URL: roblox.com/users/<ID>/profile)."; }
  };
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
go("profile");
