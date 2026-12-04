/*
 * app.js — 3D土地模型の本体
 */
(function () {
  const C = window.CHISOU;
  const GEO = C.Geo, GL = C.Geology;
  const $ = (id) => document.getElementById(id);

  // ---------- 保存（この端末のブラウザ内） ----------
  const store = {
    get(key, def) { try { const v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* 保存できない環境 */ } },
  };

  // ---------- 場所の読み込み ----------
  const params = new URLSearchParams(location.search);
  // 入り口ページで先生が登録した「配布用の画面」（app.html?p=名前）：presets.js から読む
  let presetK = null;
  function loadPresets() {
    return new Promise((res) => {
      if (window.CHISOU_PRESETS) return res(window.CHISOU_PRESETS);
      const sc = document.createElement("script");
      sc.src = "presets.js?t=" + Date.now(); // 登録してすぐ使えるように、毎回新しく読む
      sc.onload = () => res(window.CHISOU_PRESETS || []);
      sc.onerror = () => res([]);
      document.head.appendChild(sc);
    });
  }
  // 先生が画面から作った場所（この端末に保存）
  const customSites = store.get("chisou3d:customSites", []);
  let siteParam = params.get("site");
  async function boot() {
    let custom = customSites.find((c) => c.id === siteParam);
    // 共有リンクで送られてきた「画面で作った場所」：この端末になければ、リンクの中の場所の設定で開く
    if (!custom && siteParam && !C.SITE_LIST.some((s) => s.id === siteParam)) {
      await null; // スクリプトの残りの準備が終わってから読む
      const m = location.hash.match(/[#&]k=([A-Za-z0-9_-]+)/), k = m ? m[1] : presetK;
      if (k) try {
        const st = await unpackState(k);
        if (st.cs && st.cs.id === siteParam) {
          custom = st.cs;
          if (!st.kid) { customSites.push(st.cs); store.set("chisou3d:customSites", customSites); } // 先生どうし：この端末にも場所を残す
        }
      } catch (e) { console.warn(e); }
    }
    const entry = custom ? C.SITE_LIST[0] : C.SITE_LIST.find((s) => s.id === siteParam) || C.SITE_LIST[0];
    const run = () => start(custom ? makeCustomSite(C.sites[entry.id], custom) : C.sites[entry.id]).catch((e) => showError(e.message || String(e)));
    if (C.sites[entry.id]) {
      setTimeout(run, 0); // 1ファイル版：設定がすでに入っている（準備が終わってから始める）
    } else {
      const sc = document.createElement("script");
      sc.src = entry.file + "?v=20261204053625";
      // 先生が配った写真メモ（sites/notes/<id>.js）：あればいっしょに読む。なくてもそのまま始める
      sc.onload = custom ? run : () => {
        const ns = document.createElement("script");
        ns.src = "sites/notes/" + entry.id + ".js?t=" + Date.now();
        ns.onload = ns.onerror = run;
        document.body.appendChild(ns);
      };
      sc.onerror = () => showError("場所の設定ファイル（" + entry.file + "）を読み込めませんでした。ZIPの場合は「すべて展開」してから開いてください。");
      document.body.appendChild(sc);
    }
  }
  /** ひな形（最初の場所の設定）から、新しい場所の設定をつくる：層の設定は同じ、ボーリングは空 */
  function makeCustomSite(tpl, c) {
    const site = JSON.parse(JSON.stringify(Object.assign({}, tpl, { boreholes: [], mapMarks: null, dataRadius: null })));
    Object.assign(site, {
      id: c.id, title: c.name + "のまわりの大地", subtitle: "半径" + (c.half / 1000) + "kmの土地模型（地下の地層つき）",
      center: { lat: c.lat, lon: c.lon }, centerNote: c.name + "（先生が画面で作った場所）",
      half: c.half, baseHalf: undefined, baseGrid: undefined, gridSize: 160,
      landmarks: [{ name: c.name, icon: "🏫", lat: c.lat, lon: c.lon, main: true }],
      custom: true,
    });
    if (site.sample) site.sample.enabled = false;
    site.layers.forEach((l) => { if (l.id === "alluvium") l.desc = "近くの川が運んできた、やわらかい泥や砂。谷の底にたまっている。いちばん新しい層。"; });
    return site;
  }
  if (params.get("p")) {
    loadPresets().then((list) => {
      const pr = list.find((x) => x.id === params.get("p"));
      if (pr) { siteParam = pr.site; presetK = pr.k; document.title = pr.title + "｜3D土地模型"; }
      boot();
    });
  } else boot();

  function setLoading(t) { $("loadingText").textContent = t; }
  function showError(msg) {
    $("loading").classList.remove("hidden");
    $("loading").classList.add("error");
    $("loadingText").innerHTML = "⚠ " + esc(msg).replace(/\n/g, "<br>") + '<br><br><button onclick="location.reload()">もう一度読み込む</button>';
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  // ---------- 状態 ----------
  const S = {
    site: null, frame: null, grid: null, stats: null, model: null, bores: [],
    ve: 3, opacity: 1, peel: 0, visLayers: [], mode: "view", mapType: "std", cardClosed: {},
    showBores: true, lift: false, alignBores: false, pattern: true, layerPat: [], labels: true, showNotes: true, ring: true, hideStrata: false,
    teacher: false, sampleOn: true, notes: [], section: null, sectionFlip: false, sectionPts: [], hiddenBores: new Set(), savedOpacity: null, relief: "none",
    textures: {}, clipPlanes: [], noteColor: "#ffd54f", pickIds: [],
  };
  let renderer, scene, camera, controls, terrain, texMat, colMat, ambient, sun;
  const groups = {};
  const clipMats = new Set();
  const matCache = {};
  const key = (k) => "chisou3d:" + S.site.id + ":" + k;

  async function start(site) {
    if (!site) throw new Error("場所の設定が見つかりません。");
    S.site = site;
    S.shared = await readShared(); // 先生が配ったリンク（#k=…）の中身
    // 前回の続き：閉じる・スリープする直前の画面（地図・凹凸・すきとおり・高さ・見る角度など）を、この端末に残しておいて次に開いたときにもどす
    //   ふつうに開いたとき／同じ配布リンクで開いたとき、で別々に残す
    S.nicks = store.get(key("boreNick"), {});
    { // 前の「1番」の形は「①」に直しておく
      let ch = false;
      for (const [k, v] of Object.entries(S.nicks)) { const m = /^(\d+)番[ 　]?(.*)$/.exec(v); if (m) { S.nicks[k] = circled(+m[1]) + (m[2] ? " " + m[2] : ""); ch = true; } }
      if (ch) store.set(key("boreNick"), S.nicks);
    }
    S.resumeKey = key("resume:" + (location.hash ? hashStr(location.hash) : "plain"));
    S.recall = /[#&]rep=1/.test(location.hash); // 「🗂 保存した画面」から呼び出した
    if (S.recall) { history.replaceState(null, "", location.href.replace(/&rep=1/, "")); S.resumeKey = key("resume:" + hashStr(location.hash)); }
    S.resume = params.get("fresh") || S.recall ? null : store.get(S.resumeKey, null);
    if (S.resume && S.resume.v !== 1) S.resume = null;
    if (S.shared && Array.isArray(S.shared.bd) && S.shared.bd.length) {
      // リンクの中の柱状図データ：子どもはこの画面の間だけ、先生どうしは この端末の資料に足し合わせて残す
      if (S.shared.kid) S.extraBores = S.shared.bd;
      else {
        const list = store.get("chisou3d:" + site.id + ":bores", []);
        let added = 0;
        for (const b of S.shared.bd) { const i = list.findIndex((x) => x.id === b.id); if (i >= 0) list[i] = b; else { list.push(b); added++; } }
        store.set("chisou3d:" + site.id + ":bores", list);
        S.sharedBoresAdded = added;
      }
    }
    document.title = site.title + "｜3D土地模型";
    $("siteTitle").textContent = site.title;
    $("siteSub").textContent = site.subtitle || "";
    S.ve = site.defaultExaggeration || 3;
    S.mapType = store.get("chisou3d:map2", site.defaultMap || "photo"); // はじめは航空写真
    if (!C.MAP_TYPES[S.mapType]) S.mapType = "std";
    const prefs = store.get(key("prefs"), {});
    S.sampleOn = prefs.sampleOn != null ? prefs.sampleOn : !!(site.sample && site.sample.enabled);
    S.notes = store.get(key("notes"), []);
    S.labelK = +store.get("chisou3d:labelK", 0.8); S.declutter = store.get("chisou3d:declutter", true); // 名前の大きさ・重なりをへらす（模型をつくる前に）
    S.boreMarks = store.get(key("boreMarks"), {});
    S.cutNoData = store.get("chisou3d:cutNoData", true);
    S.peelMode = store.get("chisou3d:peelMode", "one");
    initShare();
    S.cutReal = store.get("chisou3d:cutReal", true); // 目立たせた柱：id → 色
    // 範囲（半径）：URLの ?r=2000 → この端末で選んだもの → 設定ファイル の順
    site.baseHalf = site.baseHalf || site.half;
    const r = parseInt(params.get("r"), 10) || (S.resume && S.resume.r) || (S.shared && S.shared.r) || store.get(key("half"), 0) || site.baseHalf;
    const f = r / site.baseHalf;
    site.half = r;
    site.gridSize = Math.round((site.baseGrid = site.baseGrid || site.gridSize || 160) * Math.min(1.6, Math.max(0.75, f)));
    if (site.sample && f !== 1) site.sample = Object.assign({}, site.sample, {
      points: site.sample.points.map((p) => Object.assign({}, p, p.lat == null ? { east: (p.east || 0) * f, north: (p.north || 0) * f } : {})) });
    $("siteSub").textContent = (site.subtitle || "").replace(/半径[0-9.]+km/, "半径" + r / 1000 + "km");
    S.frame = new GEO.Frame(site.center, site.half);

    await loadTerrain();
    rebuildGeology(false);
    initScene();
    initUI();
    buildAll();
    await setMap(S.mapType);
    setView("tilt", true);
    $("loading").classList.add("hidden");
    if (C.Help) C.Help.init();
    animate();
    // 🌐 ことば：配られたリンクに「英語」が入っていれば英語。なければ、この端末でえらんだもの
    //   配られたリンクで開いたときに子どもが切りかえたら、そのリンクだけ覚えておく
    const langKey = location.hash ? "chisou3d:lang:" + hashStr(location.hash) : "chisou3d:lang";
    S.lang = store.get(langKey, null) || (S.shared && S.shared.lang) || store.get("chisou3d:lang", "ja");
    document.querySelectorAll("#controls .panel-body > section").forEach((sec) => secTitle(sec)); // 見出しの日本語を先に覚えておく（子どもの画面の設定に使う）
    if (S.lang === "en" && C.I18N) C.I18N.start();
    $("langJa").classList.toggle("on", S.lang !== "en"); $("langEn").classList.toggle("on", S.lang === "en");
    $("langEn").onclick = () => { if (S.lang === "en") return; S.lang = "en"; store.set(langKey, "en"); $("langJa").classList.remove("on"); $("langEn").classList.add("on"); C.I18N.start(); };
    $("langJa").onclick = () => { if (S.lang !== "en") return; store.set(langKey, "ja"); saveResume(); S.noResumeSave = true; location.reload(); }; // 日本語にもどすときは、読み直す
    const first = S.resume ? resumeState(S.resume, S.shared) : S.shared;
    if (first) await applyShared(first).catch((e) => console.warn(e));
    if (S.resume) showResumeNote();
    // 配られたリンクが読めなかったとき（途中で切れた・古いiPadなど）：だまって先生の画面にせず、知らせる
    if (S.sharedBroken) setTimeout(() => alert("このリンクの中身を読めませんでした。\nリンクが途中で切れているか、このiPadのソフト（iPadOS）が古い可能性があります。\n先生からもらったリンクかQRコードを、もう一度開いてください。"), 600);
    S.resumeReady = true;
    setInterval(saveResume, 5000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveResume(); });
    window.addEventListener("pagehide", saveResume);
  }
  /** 「前回の続きで開きました」：画面の上に出す。✕ですぐ消せる（10秒たつと自然に消える） */
  function showResumeNote() {
    const el = document.createElement("div");
    el.id = "resumeNote";
    el.innerHTML = '<span>↩️ 前回の続きの画面で開きました<small>（はじめの画面にするときは ☰ → ⚙️ くわしい設定）</small></span><button type="button" aria-label="閉じる" title="閉じる">✕</button>';
    document.body.appendChild(el);
    const close = () => el.remove();
    el.querySelector("button").onclick = close;
    setTimeout(close, 10000);
  }
  function hashStr(t) { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); }
  /** 前回の続き：見え方は前回のまま。配布リンクの「中身」（子どもの画面・えらんだ柱・送られた柱など）は、リンクのものを使う */
  function resumeState(rs, sh) {
    const st = Object.assign({}, rs);
    if (sh) for (const k of ["kid", "ui", "only", "form", "bd", "tonly", "ton", "mk", "cs", "nk", "gcol", "an", "kmaps", "krel"]) if (sh[k] != null) st[k] = sh[k];
    return st;
  }
  function saveResume() {
    if (!S.resumeReady || S.noResumeSave) return;
    try {
      const st = captureState({});
      for (const k of ["mk", "cs", "bd", "tonly", "ton", "nk", "gcol", "an"]) delete st[k]; // 目印・柱のデータ・つけた名前は、それぞれの保存場所に残っている
      store.set(S.resumeKey, st);
    } catch (e) { /* 保存できなくても、使うのには困らない */ }
  }

  // ---------- 地形（標高）の読み込み ----------
  async function loadTerrain() {
    const site = S.site, n = site.gridSize || 160, half = site.half;
    const N = (n + 1) * (n + 1), step = (2 * half) / n;
    const ground = new Float32Array(N).fill(NaN);
    let missing = N;
    for (const src of C.DEM_SOURCES) {
      if (!missing) break;
      let done = 0;
      setLoading("国土地理院から地形の高さを読み込み中…（" + src.name + "）");
      const dem = await GEO.loadDem(S.frame, half, src.zoom, src.url, () => {
        done++;
        setLoading("国土地理院から地形の高さを読み込み中…（" + src.name + " " + done + "枚）");
      });
      if (!dem.ok) continue;
      missing = 0;
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const k = j * (n + 1) + i;
        if (isNaN(ground[k])) ground[k] = dem.sample(-half + i * step, -half + j * step);
        if (isNaN(ground[k])) missing++;
      }
    }
    if (missing === N) throw new Error("国土地理院のサーバーから地形データを読み込めませんでした。\n・インターネットにつながっているか確認してください。\n・アプリの中のプレビュー画面では動きません。ファイルをダウンロードして、EdgeやChromeで開いてください。\n・学校のネットワークで国土地理院（cyberjapandata.gsi.go.jp）が止められている場合もあります。");
    // 足りない所（池・川など）はまわりの平均でうめる
    for (let pass = 0; pass < 200 && missing; pass++) {
      missing = 0;
      const copy = ground.slice();
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const k = j * (n + 1) + i;
        if (!isNaN(copy[k])) continue;
        let s = 0, c = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii > n || jj > n) continue;
          const v = copy[jj * (n + 1) + ii];
          if (!isNaN(v)) { s += v; c++; }
        }
        if (c) ground[k] = s / c; else missing++;
      }
    }
    S.grid = { n, half, step, ground };
    const sorted = Array.from(ground).sort((a, b) => a - b);
    const q = (f) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
    S.stats = { min: sorted[0], max: sorted[sorted.length - 1], p02: q(0.02), p05: q(0.05), p95: q(0.95), p98: q(0.98) };
  }

  function groundAt(x, z) {
    const g = S.grid, n = g.n;
    let fi = (x + g.half) / g.step, fj = (z + g.half) / g.step;
    if (fi < 0 || fj < 0 || fi > n || fj > n) return NaN;
    const i0 = Math.min(n - 1, Math.floor(fi)), j0 = Math.min(n - 1, Math.floor(fj));
    const di = fi - i0, dj = fj - j0, a = g.ground, k = j0 * (n + 1) + i0;
    return a[k] * (1 - di) * (1 - dj) + a[k + 1] * di * (1 - dj) + a[k + n + 1] * (1 - di) * dj + a[k + n + 2] * di * dj;
  }

  // ---------- ボーリング資料と地層の推定 ----------
  function customBores() { return store.get(key("bores"), []); }
  function allBoreData() {
    const site = S.site;
    const map = new Map();
    for (const b of site.boreholes || []) if (b && b.lat != null) map.set(b.id, b);
    for (const b of S.extraBores || []) if (b && b.lat != null && !map.has(b.id)) map.set(b.id, b);
    for (const b of customBores()) {
      if (b.deleted) map.delete(b.id); else map.set(b.id, b);
    }
    let list = Array.from(map.values());
    if (S.sampleOn && site.sample) list = list.concat(GL.makeSampleBoreholes(site.sample, S.frame, groundAt, S.stats));
    return list;
  }
  function rebuildGeology(rebuild3d) {
    const site = S.site;
    const full = GL.prepareBoreholes(allBoreData(), site.layers, S.frame, groundAt)
      .filter((b) => Math.abs(b.x) <= site.half * 1.2 && Math.abs(b.z) <= site.half * 1.2);
    // 資料の高さと今の地図の高さが大きくずれた柱（5m・10m以上）は、かくせる。推定からも外すかはえらべる
    if (S.gapHide == null) { S.gapHide = store.get(key("gapHide"), 0); S.gapModel = !!store.get(key("gapModel"), false); }
    const bad = S.gapHide ? full.filter((b) => boreGap(b) >= S.gapHide) : [];
    const ok = bad.length ? full.filter((b) => !bad.includes(b)) : full;
    S.gapBad = bad;
    S.model = GL.buildModel(site.layers, S.grid, S.gapModel ? ok : full, { baseElevation: site.baseElevation });
    // 模型（地層の推定）は全部の柱から作り、画面に出す柱だけをしぼる
    S.bores = ok;
    S.allBores = S.bores;
    S.layerPat = C.Pattern.ofLayers(site.layers, full);
    updateGapUI();
    if (!S.kidOnly) {
      // えらんだ柱（onlySel）はずっと覚えておき、「全部の柱／えらんだ柱だけ」を切りかえる（onlyOn）
      const so = store.get(key("showOnly"), null);
      S.onlySel = so && so.length ? new Set(so) : null;
      S.onlyOn = !!S.onlySel && store.get(key("showOnlyOn"), true);
      S.showOnly = S.onlyOn ? S.onlySel : null;
      if (so && so.length) pushSelHist(so); // 今までの分も、記録に入れておく
    }
    applyShowOnlyList();
    const m = S.model;
    S.visLayers = site.layers.map((l, i) => i).filter((i) => {
      for (let k = 0; k < m.tops[i].length; k += 7) if (m.tops[i][k] - m.bots[i][k] > 0.05) return true;
      return false;
    });
    const noData = !S.bores.length;
    $("sampleBadge").textContent = noData ? "📄 ボーリング資料をまだ入れていません" : "⚠ 仮のボーリングデータを表示中";
    $("sampleBadge").classList.toggle("hidden", !noData && !S.bores.some((b) => b.sample));
    if (rebuild3d) {
      setPeeled(new Set([...(S.peeled || [])].filter((li) => S.visLayers.includes(li) && li !== S.visLayers[S.visLayers.length - 1])));
      buildLegend();
      buildAll();
      if (S.section) makeSection(S.section.pts, true);
    }
  }

  // ---------- 3D の準備 ----------
  function initScene() {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.localClippingEnabled = true;
    $("viewport").appendChild(renderer.domElement);
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xdfe9f0);
    camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 5, 50000);
    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.screenSpacePanning = false;
    controls.minDistance = 60;
    controls.maxDistance = S.site.half * 9;
    controls.maxPolarAngle = Math.PI * 0.92;
    applyDragMode(store.get("chisou3d:drag", "move"));
    controls.listenToKeyEvents(window); // 矢印キーで動かす
    controls.keyPanSpeed = 25;
    controls.zoomSpeed = 1.2;
    ambient = new THREE.AmbientLight(0xffffff, 0.58);
    scene.add(ambient);
    sun = new THREE.DirectionalLight(0xffffff, 0.55);
    sun.position.set(-0.6, 1, 0.45);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 0.18);
    fill.position.set(0.7, 0.3, -0.5);
    scene.add(fill);
    for (const g of ["walls", "bores", "labels", "notes", "ring", "section", "markers", "rivers", "yato", "lore", "dig", "guide"]) {
      groups[g] = new THREE.Group();
      scene.add(groups[g]);
    }
    // 地面
    const n = S.grid.n, half = S.grid.half, step = S.grid.step;
    const N = (n + 1) * (n + 1);
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3), uv = new Float32Array(N * 2);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const k = j * (n + 1) + i;
      pos[k * 3] = -half + i * step;
      pos[k * 3 + 2] = -half + j * step;
      uv[k * 2] = i / n;
      uv[k * 2 + 1] = 1 - j / n;
    }
    const idx = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    geo.setIndex(idx);
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    texMat = clipMat(new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    colMat = clipMat(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    terrain = new THREE.Mesh(geo, texMat);
    scene.add(terrain);

    window.addEventListener("resize", () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      updateViewOffset();
    });
    bindTap();
  }

  function clipMat(m) { m.clippingPlanes = S.clipPlanes; clipMats.add(m); return m; }
  function layerMat(color) {
    if (!matCache[color]) matCache[color] = clipMat(new THREE.MeshLambertMaterial({ color }));
    return matCache[color];
  }
  function setClip(planes) {
    S.clipPlanes = planes;
    for (const m of clipMats) { m.clippingPlanes = planes; m.needsUpdate = true; }
  }

  /** パネルや断面図にかくれない位置に、模型の中心がくるようにずらす */
  function updateViewOffset() {
    if (!camera) return;
    const W = window.innerWidth, H = window.innerHeight;
    let ox = 0, oy = 0;
    const ctl = $("controls");
    if (W > 760 && !ctl.classList.contains("collapsed")) ox = (ctl.offsetWidth + 12) / 2;
    const sheet = $("sectionSheet");
    if (!sheet.classList.contains("hidden")) oy = sheet.offsetHeight / 2;
    if (ox || oy) camera.setViewOffset(W, H, -ox, oy, W, H);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  /** 左ドラッグの役わり：move＝地図を動かす（右ドラッグで回す） / rotate＝回す（右ドラッグで動かす） */
  function applyDragMode(mode) {
    S.dragMode = mode;
    const M = THREE.MOUSE, T = THREE.TOUCH;
    if (mode === "move") {
      controls.mouseButtons = { LEFT: M.PAN, MIDDLE: M.DOLLY, RIGHT: M.ROTATE };
      controls.touches = { ONE: T.PAN, TWO: T.DOLLY_ROTATE };
    } else {
      controls.mouseButtons = { LEFT: M.ROTATE, MIDDLE: M.DOLLY, RIGHT: M.PAN };
      controls.touches = { ONE: T.ROTATE, TWO: T.DOLLY_PAN };
    }
    store.set("chisou3d:drag", mode);
    document.querySelectorAll("#navpad [data-drag]").forEach((b) => b.classList.toggle("on", b.dataset.drag === mode));
  }
  /** ボタンで動かす・回す・近づく */
  function nudge(kind, amount) {
    const t = controls.target, off = camera.position.clone().sub(t);
    if (kind === "pan") {
      const az = controls.getAzimuthalAngle();
      const step = off.length() * 0.25;
      // 画面の右・奥の方向（地面に平行）
      const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
      const fwd = new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az));
      const v = right.multiplyScalar(amount[0] * step).add(fwd.multiplyScalar(amount[1] * step));
      t.add(v); camera.position.add(v);
    } else if (kind === "rotate") {
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), amount);
      camera.position.copy(t).add(off);
    } else if (kind === "zoom") {
      off.multiplyScalar(amount);
      if (off.length() > controls.minDistance && off.length() < controls.maxDistance) camera.position.copy(t).add(off);
    } else if (kind === "tilt") {
      const sph = new THREE.Spherical().setFromVector3(off);
      sph.phi = Math.max(0.05, Math.min(controls.maxPolarAngle, sph.phi + amount));
      off.setFromSpherical(sph);
      camera.position.copy(t).add(off);
    }
    controls.update();
  }

  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    // 模型から遠くへ行きすぎないように
    const lim = S.site.half * 1.3, t = controls.target;
    if (Math.abs(t.x) > lim || Math.abs(t.z) > lim) {
      const cx = Math.max(-lim, Math.min(lim, t.x)) - t.x, cz = Math.max(-lim, Math.min(lim, t.z)) - t.z;
      t.x += cx; t.z += cz; camera.position.x += cx; camera.position.z += cz;
    }
    const az = controls.getAzimuthalAngle();
    // 裏（下）から見ているときは、模型の底の板をかくして、地下の柱状図が見えるようにする
    if (S.bottomMesh) S.bottomMesh.visible = camera.position.y > S.bottomMesh.position.y + 1;
    $("compass").style.setProperty("--az", (az * 180) / Math.PI + "deg"); // 針と「北」「南」の字が、いっしょに回る（字は立ったまま）
    declutterTick();
    renderer.render(scene, camera);
  }

  // ---------- 名前の重なりをへらす（地図アプリのように、重なったら だいじな方だけ出す） ----------
  //  名前の札（Sprite）に userData.dc＝だいじさ（小さいほどだいじ）をつけておき、画面の上で重なる札は、だいじでない方をかくす
  let dcKey = "", dcTime = 0;
  function declutterTick() {
    const now = performance.now();
    const key = camera.position.toArray().map((v) => v.toFixed(1)).join(",") + "|" + controls.target.toArray().map((v) => v.toFixed(1)).join(",") + "|" + renderer.domElement.width + "|" + (S.dcDirty ? Math.random() : "");
    // カメラが動いたとき（と、名前が作り直されたときのために1秒ごと）に、やり直す
    if ((key === dcKey && now - dcTime < 1000) || now - dcTime < 120) return;
    dcKey = key; dcTime = now; S.dcDirty = false;
    declutter();
  }
  function declutter() {
    scene.updateMatrixWorld(); // 作ったばかりの名前の位置も、正しく使う
    const list = [];
    scene.traverse((o) => { if (o.isSprite && o.userData.dc != null) list.push(o); });
    if (!S.declutter) { for (const sp of list) sp.material.visible = true; return; }
    const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight, P = camera.projectionMatrix.elements;
    const v = new THREE.Vector3(), cand = [];
    for (const sp of list) {
      let on = true; for (let o = sp; o; o = o.parent) if (!o.visible) { on = false; break; }
      if (!on) continue;
      v.setFromMatrixPosition(sp.matrixWorld).project(camera);
      if (v.z > 1 || v.z < -1) { sp.material.visible = false; continue; }
      const w = sp.scale.x * P[0] * W / 2, h = sp.scale.y * P[5] * H / 2;
      const cx = (v.x + 1) / 2 * W, by = (1 - v.y) / 2 * H;
      cand.push({ sp, x0: cx - w / 2, x1: cx + w / 2, y0: by - h, y1: by, pri: sp.userData.dc, d: v.z });
    }
    cand.sort((a, b) => a.pri - b.pri || a.d - b.d);
    const placed = [], m = 2;
    for (const c of cand) {
      const hit = placed.some((p) => c.x0 < p.x1 + m && c.x1 > p.x0 - m && c.y0 < p.y1 + m && c.y1 > p.y0 - m);
      c.sp.material.visible = !hit;
      if (!hit) placed.push(c);
    }
  }

  // ---------- いま見えている面 ----------
  // 地層をはがす：S.peeled＝はがした層（番号の集まり）。S.peel＝はがした層の数
  // その場所に「はがした層」があれば、その層と、その上にのっている層を取りのぞく（場所ごとに決まる）
  if (!S.peeled) S.peeled = new Set();
  function setPeeled(set) { S.peeled = set; S.peel = set.size; }
  /** ある地点で、はがした後にいちばん上に出てくる層の番号（tops/bots はその地点の各層の上・下の高さ） */
  function startAt(tops, bots) {
    if (!S.peel) return 0;
    // その場所で、はがしていない層のうち いちばん上にある層（のこした層は、下の層をはがしても その高さのまま残す）
    for (let li = 0; li < tops.length; li++) if (!S.peeled.has(li) && tops[li] - bots[li] > 0.05) return li;
    return tops.length;
  }
  const gridStart = (k) => startAt(S.model.tops.map((t) => t[k]), S.model.bots.map((b) => b[k]));
  function peelLayer() { return 0; } // （古いしくみの名残り）
  function surfaceHeights() {
    if (S.peel === 0) return S.grid.ground;
    const m = S.model, L = m.tops.length, out = new Float32Array(m.tops[0].length);
    for (let k = 0; k < out.length; k++) {
      const st = gridStart(k);
      out[k] = st === 0 ? S.grid.ground[k] : st < L ? m.tops[st][k] : m.base;
    }
    return out;
  }
  function surfaceAt(x, z) {
    if (S.peel === 0) return groundAt(x, z);
    const s = GL.sampleModel(S.model, x, z);
    const st = startAt(s.tops, s.bots);
    return st === 0 ? groundAt(x, z) : st < s.tops.length ? s.tops[st] : S.model.base;
  }
  // 柄（まじっている物）：柱は土の名前から、模型は層ごとに
  function patOf(sg) { return S.pattern && sg ? C.Pattern.ofSoil(sg.soil, sg.layer) : null; }
  function layerPatOf(li) { return S.pattern && !S.hideStrata ? S.layerPat[li] || null : null; }
  function patSwatch(color, p) {
    return '<svg class="patsw" viewBox="0 0 22 22" width="22" height="22"><rect width="22" height="22" fill="' + color + '"/>' + (p ? C.Pattern.svgFills(p).map((f) => '<rect width="22" height="22" fill="' + f + '"/>').join("") : "") + "</svg>";
  }
  function strataColor(li) { return S.hideStrata ? "#b8b0a2" : S.site.layers[li].color; }

  // ---------- 作り直し ----------
  function buildAll() {
    updateTerrain();
    buildRivers();
    buildYato();
    buildWalls();
    buildBores();
    buildLabels();
    buildNotes();
    buildRing();
    buildLore();
    buildDig();
    buildCutGuide();
    if (S.section) buildSectionRibbon();
    updateMarkers();
  }

  function updateTerrain() {
    const h = surfaceHeights(), ve = S.ve, m = S.model;
    const pos = terrain.geometry.attributes.position, col = terrain.geometry.attributes.color;
    const from = peelLayer();
    const c = new THREE.Color();
    const terr = S.relief === "terrace" && S.peel === 0;
    for (let k = 0; k < h.length; k++) {
      pos.array[k * 3 + 1] = (terr ? terraceOf(h[k]) : h[k]) * ve;
      if (S.peel > 0) {
        let li = gridStart(k);
        while (li < m.tops.length && (m.tops[li][k] - m.bots[li][k] < 0.05 || S.peeled.has(li))) li++;
        c.set(li < m.tops.length ? strataColor(li) : "#555555");
        col.array[k * 3] = c.r; col.array[k * 3 + 1] = c.g; col.array[k * 3 + 2] = c.b;
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    terrain.geometry.computeVertexNormals();
    terrain.geometry.computeBoundingSphere();
    terrain.material = S.peel > 0 ? colMat : texMat;
    applyOpacity();
  }

  function setOpacity(v) {
    S.opacity = v;
    $("opacityRange").value = v;
    applyOpacity();
  }
  function applyOpacity() {
    for (const m of [texMat, colMat]) {
      m.transparent = S.opacity < 0.999;
      m.opacity = S.opacity;
      m.depthWrite = S.opacity > 0.6;
      m.needsUpdate = true;
    }
  }

  /** 縦の壁（側面・断面）をつくる。samples: [{x,z,tops,bots}] */
  function wallMesh(samples, outer) {
    const L = S.site.layers.length, ve = S.ve, from = 0;
    // 模型を切ったときの「切り口の色を消す」（予想して色をぬる用）：切り口とまわりのかべを白く、境の線も出さない
    // outer：模型のまわりの側面。「まわりの側面の地層をかくす」のときは、色と境の線を出さない（予想するとき用）
    const blank = !!(S.cutBlank && S.mode === "cut" && S.section) || !!(outer && S.wallBlank);
    const terr = S.relief === "terrace" && S.peel === 0;
    const pos = [], col = [], lines = [], pat = [], puv = [], faceLayer = [];
    const c = new THREE.Color();
    let dist = 0;
    for (let i = 0; i < samples.length - 1; i++) {
      const a = samples[i], b = samples[i + 1];
      const d0 = dist, d1 = (dist += Math.hypot(b.x - a.x, b.z - a.z));
      const sa = startAt(a.tops, a.bots), sb = startAt(b.tops, b.bots);
      for (let li = 0; li < L; li++) {
        let ta = a.tops[li], ba = a.bots[li], tb = b.tops[li], bb = b.bots[li];
        if (li < sa || S.peeled.has(li)) ta = ba; // はがした層は かかない（のこした層の下は すき間になる）
        if (li < sb || S.peeled.has(li)) tb = bb;
        if (terr) { // 段々模型：段の高さより上は切る
          const A = terraceOf(a.g), B = terraceOf(b.g);
          ta = Math.min(ta, A); ba = Math.min(ba, A); tb = Math.min(tb, B); bb = Math.min(bb, B);
        }
        if (ta - ba < 0.01 && tb - bb < 0.01) continue;
        c.set(blank ? "#f6f3ec" : strataColor(li));
        const lp = blank ? null : layerPatOf(li), pn = C.Pattern.num(lp), pw = lp && lp.weak ? 1 : 0;
        const v = [[a.x, ta, a.z], [b.x, tb, b.z], [b.x, bb, b.z], [a.x, ba, a.z]], du = [d0, d1, d1, d0];
        for (const t of [0, 1, 2, 0, 2, 3]) {
          pos.push(v[t][0], v[t][1] * ve, v[t][2]);
          col.push(c.r, c.g, c.b);
          pat.push(pn, pw); puv.push(du[t], v[t][1] * ve);
        }
        faceLayer.push(li, li);
        if (!S.hideStrata && !blank) lines.push(a.x, ba * ve, a.z, b.x, bb * ve, b.z);
      }
      let ta = sa < L ? a.tops[sa] : a.bots[L - 1], tb = sb < L ? b.tops[sb] : b.bots[L - 1];
      if (terr) { ta = Math.min(ta, terraceOf(a.g)); tb = Math.min(tb, terraceOf(b.g)); }
      lines.push(a.x, ta * ve + 0.3, a.z, b.x, tb * ve + 0.3, b.z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute("pat", new THREE.Float32BufferAttribute(pat, 2));
    g.setAttribute("puv", new THREE.Float32BufferAttribute(puv, 2));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, clipMat(C.Pattern.material3d(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), Math.max(6, S.site.half * 0.011))));
    if (!blank) mesh.userData.pick = { type: "strata" }; // 層をタップすると、何の土かの説明（色を消しているときは ひみつ）
    mesh.userData.faceLayer = faceLayer;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
    const line = new THREE.LineSegments(lg, clipMat(new THREE.LineBasicMaterial({ color: 0x333333, transparent: true, opacity: 0.55 })));
    const grp = new THREE.Group();
    grp.add(mesh, line);
    return grp;
  }

  function disposeGroup(g) {
    while (g.children.length) {
      const o = g.children.pop();
      o.traverse((c) => {
        if (c.geometry) c.geometry.dispose();
        if (c.material && !Object.values(matCache).includes(c.material)) {
          if (c.material.map) c.material.map.dispose();
          clipMats.delete(c.material);
          c.material.dispose();
        }
      });
    }
  }

  function gridSample(i, j) {
    const n = S.grid.n, k = j * (n + 1) + i, m = S.model;
    return { x: -S.grid.half + i * S.grid.step, z: -S.grid.half + j * S.grid.step, g: S.grid.ground[k], tops: m.tops.map((a) => a[k]), bots: m.bots.map((a) => a[k]) };
  }

  function buildWalls() {
    disposeGroup(groups.walls);
    const n = S.grid.n;
    const edges = [[], [], [], []];
    for (let t = 0; t <= n; t++) {
      edges[0].push(gridSample(t, 0));
      edges[1].push(gridSample(n, t));
      edges[2].push(gridSample(n - t, n));
      edges[3].push(gridSample(0, n - t));
    }
    for (const e of edges) groups.walls.add(wallMesh(e, true));
    const h = S.grid.half;
    const bottom = new THREE.Mesh(new THREE.PlaneGeometry(2 * h, 2 * h), clipMat(new THREE.MeshLambertMaterial({ color: 0x4a4f55, side: THREE.DoubleSide })));
    bottom.rotation.x = -Math.PI / 2;
    bottom.position.y = S.model.base * S.ve - 0.2;
    groups.walls.add(bottom);
    S.bottomMesh = bottom;
  }

  // ---------- 文字ラベル（画面上で一定の大きさ） ----------
  function makeLabel(text, o) {
    o = o || {};
    const dpr = 2, fs = (o.size || 15) * dpr, pad = 7 * dpr;
    const lines = text === "" && o.head ? [] : String(text).split("\n"); // 大きな字の行だけの名札もつくれる
    const cv = document.createElement("canvas");
    const ctx = cv.getContext("2d");
    const font = (o.bold ? "bold " : "") + fs + 'px "BIZ UDPGothic","Hiragino Kaku Gothic ProN","Meiryo",sans-serif';
    ctx.font = font;
    const hfs = Math.round(fs * (o.headK || 2.1)), hfont = "bold " + hfs + 'px "BIZ UDPGothic","Hiragino Kaku Gothic ProN","Meiryo",sans-serif';
    let hw = 0; if (o.head) { ctx.font = hfont; hw = ctx.measureText(o.head).width; ctx.font = font; }
    const hh = o.head ? hfs * 1.15 : 0;
    const w = Math.ceil(Math.max(hw, 0, ...lines.map((l) => ctx.measureText(l).width))) + pad * 2;
    const lh = fs * 1.3;
    const h = Math.ceil(hh + lines.length * lh + pad * 2 - (lines.length ? lh - fs : 0));
    cv.width = w; cv.height = h + 10 * dpr;
    ctx.font = font;
    ctx.fillStyle = o.bg || "rgba(255,255,255,0.93)";
    ctx.strokeStyle = o.border || "rgba(0,0,0,0.25)";
    ctx.lineWidth = 2;
    roundRect(ctx, 1, 1, w - 2, h - 2, 8 * dpr);
    ctx.fill(); ctx.stroke();
    ctx.beginPath(); // しっぽ
    ctx.moveTo(w / 2 - 7 * dpr, h - 2); ctx.lineTo(w / 2, h + 9 * dpr); ctx.lineTo(w / 2 + 7 * dpr, h - 2);
    ctx.fill();
    ctx.fillStyle = o.color || "#1f2a33";
    ctx.textBaseline = "top";
    if (o.head) { ctx.font = hfont; ctx.fillStyle = o.headColor || "#c62828"; ctx.fillText(o.head, pad, pad); ctx.font = font; ctx.fillStyle = o.color || "#1f2a33"; }
    lines.forEach((l, i) => ctx.fillText(l, pad, pad + hh + i * lh));
    const tex = new THREE.CanvasTexture(cv);
    tex.minFilter = THREE.LinearFilter;
    const mat = clipMat(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false }));
    const sp = new THREE.Sprite(mat);
    const k = 0.00052 * (o.scale || 1) * (S.labelK || 1); // S.labelK：名前の大きさ（小・中・大）
    sp.scale.set(cv.width * k, cv.height * k, 1);
    sp.center.set(0.5, 0);
    sp.renderOrder = 10;
    return sp;
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function pinLine(x, z, y1, y2, color) {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, y1, z), new THREE.Vector3(x, y2, z)]);
    return new THREE.Line(g, clipMat(new THREE.LineBasicMaterial({ color: color || 0x333333 })));
  }

  // ---------- ボーリングの柱 ----------
  /** 柱をかく高さ：資料の高さ（ほった時の地面の標高）か、今の地図の地面にそろえるか。
   *  そろえるのは「見せ方」だけで、地層の推定（模型）はいつも資料の高さから作る */
  function boreTop(b) {
    if (!S.alignBores) return b.elev;
    const g = groundAt(b.x, b.z);
    return isNaN(g) ? b.elev : g;
  }
  function buildBores() {
    disposeGroup(groups.bores);
    const ve = S.ve, R = Math.max(6, S.site.half * (S.lift ? 0.018 : 0.011));
    const ids = {};
    S.site.layers.forEach((l, i) => (ids[l.id] = i));
    // 名前を出すボーリング：近くに集まっている所は、深く掘ったものを優先して間引く
    const minD = Math.max(150, S.site.half * 0.22);
    const named = new Set(), placed = [];
    for (const b of S.bores) if (markOf(b.id)) { named.add(b.id); placed.push(b); }
    for (const b of S.bores) if (nickOf(b.id) && S.boreNames !== "none" && !named.has(b.id)) { named.add(b.id); placed.push(b); } // 名前をつけた柱は、いつも名前を出す
    const order = S.bores.filter((b) => !isNaN(b.elev)).sort((a, b) =>
      (S.hiddenBores.has(b.id) - S.hiddenBores.has(a.id)) || (b.depth - a.depth));
    for (const b of order) {
      // 「えらんだ柱だけ」のときは、名前を出さず ● の印だけにする（「？」にした柱は名前つき）
      const dotsOnly = (S.showOnly || S.boreNames !== "name") && !S.boreSel; // 「● だけ」「名前も●もなし」のときは名前を作らない
      if (S.hiddenBores.has(b.id) || (!dotsOnly && (S.bores.length <= 30 || !placed.some((p) => Math.hypot(p.x - b.x, p.z - b.z) < minD)))) {
        named.add(b.id); placed.push(b);
      }
    }
    // 柱は全部まとめて1つの形にする（本数が多くても軽く動くように）
    const segsN = S.bores.length > 60 ? 10 : 20;
    const unit = new THREE.CylinderGeometry(1, 1, 1, segsN).toNonIndexed();
    const up = unit.attributes.position.array, un = unit.attributes.normal.array, uu = unit.attributes.uv.array, nv = up.length / 3;
    const pos = [], nor = [], col = [], lpos = [], lcol = [], pat = [], puv = [];
    const c = new THREE.Color(), pinBlue = new THREE.Color(0x1f5f99), pinOrange = new THREE.Color(0xb85c00);
    if (!matCache.__dot) {
      matCache.__dot = makeLabel("●", { bg: "#e3f0fb", color: "#1f5f99", size: 8, scale: 0.9 }).material;
      matCache.__dotScale = makeLabel("●", { size: 8, scale: 0.9 }).scale.clone();
    }
    for (const b of S.bores) {
      if (isNaN(b.elev) || Math.abs(b.x) > S.site.half || Math.abs(b.z) > S.site.half) continue;
      const hidden = S.hiddenBores.has(b.id);
      const lift = S.lift ? b.depth * ve + 25 : 0, e = boreTop(b);
      if (!hidden) for (const sg of b.segs) {
        const h = Math.max(0.05, (sg.to - sg.from) * ve), cy = (e - (sg.from + sg.to) / 2) * ve + lift;
        c.set(segColor(sg));
        const sp = patOf(sg), pn = C.Pattern.num(sp), pw = sp && sp.weak ? 1 : 0;
        for (let v = 0; v < nv; v++) {
          const y = cy + up[v * 3 + 1] * h;
          pos.push(b.x + up[v * 3] * R, y, b.z + up[v * 3 + 2] * R);
          nor.push(un[v * 3], un[v * 3 + 1], un[v * 3 + 2]);
          col.push(c.r, c.g, c.b);
          pat.push(pn, pw); puv.push(uu[v * 2] * 2 * Math.PI * R, y);
        }
      }
      const top = e * ve + lift;
      const pinTop = S.lift ? top + 18 : Math.max(top, surfaceAt(b.x, b.z) * S.ve) + 45;
      const mk = S.boreSel ? (S.boreSel.has(b.id) ? SEL_MARK : null) : markOf(b.id);
      const pc = mk ? new THREE.Color(mk.c) : b.sample ? pinOrange : pinBlue;
      const pTop = mk ? pinTop + 35 : pinTop; // 目立たせた柱は、旗を高く
      lpos.push(b.x, S.lift ? e * ve : top, b.z, b.x, pTop, b.z);
      lcol.push(pc.r, pc.g, pc.b, pc.r, pc.g, pc.b);
      if (mk) {
        // ぼうを太く見せるため、少しずらした線をもう2本
        for (const [dx, dz] of [[R * 0.35, 0], [0, R * 0.35]]) {
          lpos.push(b.x + dx, S.lift ? e * ve : top, b.z + dz, b.x + dx, pTop, b.z + dz);
          lcol.push(pc.r, pc.g, pc.b, pc.r, pc.g, pc.b);
        }
      }
      let lab;
      if (mk) {
        lab = makeLabel((mk === SEL_MARK ? "✅ " : "★ ") + fullName(b.name), { bg: mk.c, color: mk.fg, border: "#ffffff", size: 16, bold: true, head: nickOf(b.id) || "", headColor: mk.fg });
      } else if (named.has(b.id)) {
        lab = makeLabel(nickOf(b.id) ? (hidden ? "？（予想中）" : "") : (hidden ? "？" + fullName(b.name) + "（予想中）" : (b.sample ? "" : "🔍") + fullName(b.name)), { head: nickOf(b.id) || "", headK: nickOf(b.id) ? 20 / 13 : 2.1, bg: b.sample ? "#fff1dc" : "#e3f0fb", color: b.sample ? "#8a4500" : "#12497a", size: 13, bold: true });
      } else {
        lab = new THREE.Sprite(matCache.__dot); // 名前なしの点は、同じ絵を使い回す
        lab.scale.copy(matCache.__dotScale);
        lab.center.set(0.5, 0);
        lab.renderOrder = 10;
      }
      lab.position.set(b.x, pTop, b.z);
      if (mk) lab.renderOrder = 12;
      lab.userData.pick = { type: "bore", id: b.id };
      lab.userData.isLabel = true;
      if (mk) lab.userData.dc = 1.5; else if (named.has(b.id)) lab.userData.dc = hidden ? 1.5 : 9; // 名前のない●は、かくさない
      if (nickOf(b.id) && named.has(b.id)) { lab.userData.dc = -1; lab.renderOrder = 13; } // 番号・つけた名前の名札は、学校名などより先に出す
      groups.bores.add(lab);
    }
    unit.dispose();
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute("pat", new THREE.Float32BufferAttribute(pat, 2));
      g.setAttribute("puv", new THREE.Float32BufferAttribute(puv, 2));
      groups.bores.add(new THREE.Mesh(g, clipMat(C.Pattern.material3d(new THREE.MeshLambertMaterial({ vertexColors: true }), R * 1.1))));
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lpos, 3));
    lg.setAttribute("color", new THREE.Float32BufferAttribute(lcol, 3));
    const pins = new THREE.LineSegments(lg, clipMat(new THREE.LineBasicMaterial({ vertexColors: true })));
    pins.userData.isPin = true; // 旗のぼう（「名前も●もなし」のときはかくす）
    groups.bores.add(pins);
    applyVisibility();
  }

  // ---------- 先生の仲間分け（資料の土の名前 → 先生が決めた仲間） ----------
  //  g：[{n:名前, c:色, k:[ふくまれる言葉], f:先に見る, d:説明}]、m：{資料の名前: 仲間の番号}（1つずつ決めたもの）
  const DEFAULT_GROUPS = {
    v: 2,
    g: [
      { n: "火山灰", c: "#b5523b", k: ["ローム", "火山灰", "軽石", "スコリア", "凝灰", "浮石", "黒ボク", "黒ぼく"], f: 1, d: "火山からふき出されて、降り積もった物（関東ローム層など）" },
      { n: "泥岩", c: "#5f6f80", k: ["泥岩", "土丹", "固結"], d: "どろが長い年月でおし固められてできた岩" },
      { n: "シルト", c: "#8f9fa6", k: ["シルト", "粘土", "粘性土", "泥", "どろ", "腐植", "有機質", "泥炭"], d: "どろの仲間。砂より小さいつぶ（ねん土もここにまとめています）" },
      { n: "砂", c: "#e6cf7e", k: ["砂"], d: "つぶが0.06〜2mm" },
      { n: "れき", c: "#c8955a", k: ["礫", "れき", "レキ", "玉石", "砂利"], d: "つぶが2mm以上" },
      { n: "盛り土", c: "#bdb3a3", k: ["盛土", "埋土", "表土", "客土", "舗装", "アスファルト", "コンクリート"], f: 1, d: "家や道路をつくるときに、人が盛った土" },
    ],
    m: {},
  };
  // 見本の仲間分け（「✏️ 仲間分けを決める」のボタンで選ぶ）
  const G_ASH = ["ローム", "火山灰", "軽石", "スコリア", "凝灰", "浮石", "黒ボク", "黒ぼく"], G_FILL = ["盛土", "埋土", "表土", "客土", "舗装", "アスファルト", "コンクリート"];
  const G_GRAVEL = ["礫", "れき", "レキ", "玉石", "砂利"], G_MUDSTONE = ["泥岩", "土丹", "固結"];
  const GROUP_PRESETS = {
    textbook: { label: "📘 教科書どおり（れき・砂・どろ・火山灰・泥岩）", v: 2, m: {}, g: [
      { n: "れき", c: "#c8955a", k: G_GRAVEL, d: "つぶが2mm以上。流れる水に運ばれて、角がとれて丸い" },
      { n: "砂", c: "#e6cf7e", k: ["砂"], d: "つぶが約0.06〜2mm" },
      { n: "どろ", c: "#8f9fa6", k: ["シルト", "粘土", "粘性土", "泥", "どろ", "腐植", "有機質", "泥炭"], d: "つぶが約0.06mm以下（資料の「シルト」「粘土」も どろ）" },
      { n: "火山灰", c: "#b5523b", k: G_ASH, f: 1, d: "火山からふき出された物。つぶが角ばっている（関東ローム層など）" },
      { n: "泥岩", c: "#5f6f80", k: G_MUDSTONE, d: "どろが長い年月でおし固められてできた岩石" },
      { n: "盛り土", c: "#bdb3a3", k: G_FILL, f: 1, d: "家や道路をつくるときに、人が盛った土（教科書にはない）" },
    ] },
    five: { label: "🖐 5つ（火山灰・泥岩・シルト・砂・れき）", v: 2, m: {}, g: DEFAULT_GROUPS.g },
    detail: { label: "🔍 くわしく（シルトと粘土を分ける）", v: 2, m: {}, g: [
      { n: "火山灰", c: "#b5523b", k: G_ASH, f: 1, d: "火山からふき出されて、降り積もった物（関東ローム層など）" },
      { n: "泥岩", c: "#5f6f80", k: G_MUDSTONE, d: "どろが長い年月でおし固められてできた岩" },
      { n: "粘土", c: "#7d8a99", k: ["粘土", "粘性土", "泥", "どろ", "腐植", "有機質", "泥炭"], d: "どろの中で、いちばん小さいつぶ（約0.005mm以下）。ぬれるとねばる" },
      { n: "シルト", c: "#a3b1a8", k: ["シルト"], d: "どろの中で、粘土より少し大きいつぶ（約0.005〜0.06mm）" },
      { n: "砂", c: "#e6cf7e", k: ["砂"], d: "つぶが約0.06〜2mm" },
      { n: "れき", c: "#c8955a", k: G_GRAVEL, d: "つぶが2mm以上" },
      { n: "盛り土", c: "#bdb3a3", k: G_FILL, f: 1, d: "家や道路をつくるときに、人が盛った土" },
    ] },
  };
  // 前のはじめの仲間分け（名前を変えていないもの）は、新しいはじめの仲間分けにおきかえる
  const OLD_DEFAULT_NAMES = "盛り土,火山灰の仲間,れき,砂,シルト,ねん土（どろ）,かたい岩";
  function storedGroups() {
    const g = store.get("chisou3d:groups", null);
    if (g && !g.v && g.g && g.g.map((x) => x.n).join(",") === OLD_DEFAULT_NAMES && !Object.keys(g.m || {}).length) return null;
    return g;
  }
  const groupsCfg = () => S.groupsShared || storedGroups() || DEFAULT_GROUPS;
  /** 資料の土の名前 → 仲間の番号（-1 は どれでもない） */
  function groupIdx(soil, cfg) {
    cfg = cfg || groupsCfg();
    const s0 = String(soil || "");
    if (cfg.m && cfg.m[s0] != null && cfg.g[cfg.m[s0]]) return cfg.m[s0];
    for (let i = 0; i < cfg.g.length; i++) if (cfg.g[i].f && cfg.g[i].k.some((k) => k && s0.includes(k))) return i;
    let best = -1, bi = -1, bl = 0;
    cfg.g.forEach((g, i) => { if (g.f) return; for (const k of g.k) { if (!k) continue; const j = s0.lastIndexOf(k); if (j >= 0 && (j + k.length > bi + bl || (j + k.length === bi + bl && k.length > bl))) { best = i; bi = j; bl = k.length; } } });
    return best;
  }
  const OTHER_GROUP = { n: "その他", c: "#cccccc", d: "" };
  const groupOf = (sg) => { const cfg = groupsCfg(), i = groupIdx(sg.soil, cfg); return i >= 0 ? cfg.g[i] : OTHER_GROUP; };
  /** ボーリングの1区間の色：地層の種類で／つぶの大きさで／先生の仲間分けで（先生・子どもが切りかえ） */
  // ストローによくある色（＋濃い灰色・うすい灰色）
  const STRAW_COLORS = [
    { n: "赤", c: "#e53935" }, { n: "オレンジ", c: "#fb8c00" }, { n: "黄", c: "#fdd835" }, { n: "黄緑", c: "#9ccc65" }, { n: "緑", c: "#2e7d32" },
    { n: "水色", c: "#4fc3f7" }, { n: "青", c: "#1e63c8" }, { n: "紫", c: "#8e24aa" }, { n: "ピンク", c: "#f48fb1" }, { n: "茶", c: "#8d5a3c" },
    { n: "黒", c: "#222222" }, { n: "濃い灰色", c: "#5f6368" }, { n: "うすい灰色", c: "#c4c7c9" }, { n: "白", c: "#ffffff" }, { n: "とうめい（白っぽい）", c: "#eef3f5" },
  ];
  /** つぶの大きさの色：先生が変えた色（配られたリンクの色）があれば、それを使う */
  function grainColor(k) {
    // もとの色がふつう。「先生が決めた色」にしたときだけ、決めた色を使う（決めた色は、もとの色にしても消えずに残る）
    const ov = S.grainColorsShared || (store.get("chisou3d:useMyColors", false) ? store.get("chisou3d:grainColors", {}) : {});
    return ov[k] || (C.GRAINS[k] || C.GRAINS.unknown).color;
  }
  function segColor(sg) {
    if (S.colorBy === "custom") return groupOf(sg).c;
    if (S.colorBy === "grain") return grainColor(C.BoringXML.grainOf(sg.soil, sg.layer));
    const l = sg.layer && S.site.layers.find((x) => x.id === sg.layer);
    return l ? l.color : "#999999";
  }
  function segName(sg) {
    if (S.colorBy === "custom") return groupOf(sg).n;
    if (S.colorBy === "grain") return C.GRAINS[C.BoringXML.grainOf(sg.soil, sg.layer)].name;
    const l = sg.layer && S.site.layers.find((x) => x.id === sg.layer);
    return l ? l.short || l.name : sg.soil;
  }
  function originTag(l) { const o = C.ORIGINS[l.origin]; return o ? o.icon : ""; }

  // 目立たせる色（柱の旗・ぼう・断面図の名前）
  const MARK_COLORS = [
    { c: "#e53935", n: "赤", fg: "#fff" }, { c: "#fbc02d", n: "黄", fg: "#3a2a00" },
    { c: "#43a047", n: "緑", fg: "#fff" }, { c: "#8e24aa", n: "むらさき", fg: "#fff" },
  ];
  const markOf = (id) => MARK_COLORS.find((m) => m.c === S.boreMarks[id]);
  const SEL_MARK = { c: "#2e7d32", fg: "#ffffff", n: "えらんだ柱" };
  // ---------- 模型に表示する柱を、えらんだものだけにする ----------
  /** 資料の高さ（孔口標高）と今の地図の高さの差（m）。資料に高さが書いていない柱は 0 */
  function boreGap(b) {
    return typeof b.elevation === "number" && !isNaN(b.demElev) ? Math.abs(b.elev - b.demElev) : 0;
  }
  function updateGapUI() {
    if (!$("gapSeg")) return;
    [["gapOff", 0], ["gap5", 5], ["gap10", 10]].forEach(([id, v]) => $(id).classList.toggle("on", S.gapHide === v));
    $("chkGapModel").checked = !!S.gapModel;
    $("gapModelRow").classList.toggle("hidden", !S.gapHide);
    const n = (S.gapBad || []).length;
    $("gapState").textContent = !S.gapHide ? "" :
      S.gapHide + "m以上ずれた柱 " + n + " 本をかくしています（" + (S.gapModel ? "地層の推定からも外しています" : "地層の推定には使っています") + "）";
  }
  function setGap(v, model) {
    S.gapHide = v; S.gapModel = !!model;
    store.set(key("gapHide"), v); store.set(key("gapModel"), S.gapModel);
    rebuildGeology(true);
  }
  // ---------- えらんだ柱を なくさないために ----------
  //  ・えらぶたびに「前にえらんだ柱」として10回分を残す（まちがって消しても もどせる）
  //  ・ほかのタブで変えたら、こちらも合わせる（古いタブが上書きして消すのをふせぐ）
  //  ・ブラウザに「この端末の保存を消さないで」とたのむ
  function saveSel() {
    if (S.kidOnly) return;
    store.set(key("showOnly"), S.onlySel ? [...S.onlySel] : null); store.set(key("showOnlyOn"), !!S.onlyOn);
    if (S.onlySel && S.onlySel.size) pushSelHist([...S.onlySel]);
    if (store.get("chisou3d:autoNum", false) && groups.bores) numberSelected(false, true); // 🔢 自動で番号
    updateOnlyBoresUI && $("onlyBoresUndo") && updateSelHistBtn();
  }
  function pushSelHist(ids) {
    const h = store.get(key("showOnlyHist"), []), sig = ids.slice().sort().join("|");
    if (h[0] && h[0].ids.slice().sort().join("|") === sig) return;
    h.unshift({ t: Date.now(), ids }); store.set(key("showOnlyHist"), h.slice(0, 10));
  }
  function selHistOthers() {
    const cur = S.onlySel ? [...S.onlySel].sort().join("|") : "";
    return store.get(key("showOnlyHist"), []).filter((e) => e.ids.slice().sort().join("|") !== cur);
  }
  function updateSelHistBtn() { $("onlyBoresUndo").classList.toggle("hidden", S.kidOnly || !selHistOthers().length); }
  function showSelHist() {
    const list = selHistOthers(), known = new Set((S.allBores || S.bores).map((b) => b.id));
    if (!list.length) { flashHint("前にえらんだ柱の記録はありません"); return; }
    const d2 = (n) => String(n).padStart(2, "0"), when = (t) => { const d = new Date(t); return (d.getMonth() + 1) + "/" + d.getDate() + " " + d2(d.getHours()) + ":" + d2(d.getMinutes()); };
    openDetail("<h3>↩️ 前にえらんだ柱</h3><p class=\"hint\">この端末で、前にえらんでいた柱の組み合わせです（新しい順・10回分）。「もどす」で、その柱をえらんだ状態にもどします。</p>" +
      '<table class="sellist"><tr><th>いつ</th><th>本数</th><th>柱（はじめの2本）</th><th></th></tr>' +
      list.map((e, i) => { const names = e.ids.map((id) => (S.allBores || S.bores).find((b) => b.id === id)).filter(Boolean).slice(0, 2).map((b) => esc(b.name.length > 12 ? b.name.slice(0, 12) + "…" : b.name)).join("、");
        return "<tr><td>" + when(e.t) + "</td><td>" + e.ids.filter((id) => known.has(id)).length + "本</td><td>" + names + "…</td><td><button type=\"button\" data-rs=\"" + i + "\" class=\"nowrap\">もどす</button></td></tr>"; }).join("") + "</table>");
    $("detailBody").querySelectorAll("[data-rs]").forEach((b) => (b.onclick = () => {
      const e = list[+b.dataset.rs]; if (!e) return;
      if (S.onlySel && S.onlySel.size) pushSelHist([...S.onlySel]); // 今の分も残しておく
      S.onlySel = new Set(e.ids); S.onlyOn = true; S.showOnly = S.onlySel;
      saveSel(); applyShowOnlyList(); buildBores(); applyVisibility(); updateOnlyBoresUI();
      if (S.section) openSectionSheet();
      $("detail").classList.add("hidden");
      flashHint("↩️ 前にえらんだ柱（" + S.onlySel.size + "本）にもどしました");
    }));
  }
  function applyShowOnlyList() {
    const all = S.allBores || S.bores;
    S.bores = S.boreSel || !S.showOnly ? all : all.filter((b) => S.showOnly.has(b.id));
  }
  function updateOnlyBoresUI() {
    const n = S.onlySel ? S.onlySel.size : 0, total = (S.allBores || S.bores).length;
    $("onlyBoresState").textContent = !n ? "全部の柱を表示中（" + total + "本）" : S.onlyOn ? "✅ えらんだ " + n + " 本だけ表示中" : "全部の柱を表示中（えらんだ " + n + " 本は覚えています）";
    $("onlySeg").classList.toggle("hidden", !n);
    $("onlyAll").classList.toggle("on", !S.onlyOn);
    $("onlySelBtn").classList.toggle("on", !!S.onlyOn && n > 0);
    $("onlySelBtn").textContent = "えらんだ柱だけ（" + n + "本）";
    $("onlyBoresPick").textContent = n ? "📍 えらび直す" : "📍 表示する柱をえらぶ";
    $("onlyBoresReset").classList.toggle("hidden", !n);
    $("onlyBoresList").classList.toggle("hidden", !n);
  }
  /** えらんだ柱の一覧（番号は 3Dプリンター用データの「地点①」と同じ順） */
  function selectedBoreList() {
    const all = S.allBores || S.bores;
    // 学校（模型のまん中）から近い順。番号・PDF・3Dプリンターの「地点1・2…」がそろう
    return S.onlySel ? all.filter((b) => S.onlySel.has(b.id)).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)) : [];
  }
  /** えらんだ柱に、学校から近い順に「①②…」をつける（つけた名前があれば、その前に足す） */
  // 番号は ①②…（50まで）。51からは数字だけ。前の「1番」の形も読める
  const circled = (n) => n <= 20 ? String.fromCharCode(0x245f + n) : n <= 35 ? String.fromCharCode(0x3250 + n - 20) : n <= 50 ? String.fromCharCode(0x32b0 + n - 35) : String(n);
  const NUM_RE = /^(?:\d+番|[\u2460-\u2473\u3251-\u325f\u32b1-\u32bf]|\d+(?=[ 　]|$))[ 　]?/;
  const NUM_SPLIT = /^(\d+番|[\u2460-\u2473\u3251-\u325f\u32b1-\u32bf]|\d+(?=[ 　]|$))[ 　]?(.*)$/;
  // 番号の読みとり（①→1、"51"→51、前の「3番」→3）
  function numOf(v) {
    const m = String(v || "").match(NUM_SPLIT); if (!m) return 0;
    const t = m[1], c = t.charCodeAt(0);
    if (/番$/.test(t) || /^\d+$/.test(t)) return parseInt(t, 10);
    if (c >= 0x2460 && c <= 0x2473) return c - 0x245f;
    if (c >= 0x3251 && c <= 0x325f) return c - 0x3250 + 20;
    if (c >= 0x32b1 && c <= 0x32bf) return c - 0x32b0 + 35;
    return 0;
  }
  // 先生が自分でえらんだ番号：{柱のid: 番号}（0＝番号なし）。自動の番号づけは、これをかえない
  const numManual = () => store.get(key("numManual"), {});
  function numberSelected(remove, quiet) {
    const list = selectedBoreList();
    const nicks = store.get(key("boreNick"), {});
    const man = remove ? {} : numManual();
    if (remove) store.set(key("numManual"), {});
    const sel = new Set(list.map((b) => b.id));
    if (quiet) {
      // 自動：えらんでいない柱についていた番号は外す（自分でえらんだ番号も）
      for (const [id, v] of Object.entries(nicks)) if (!sel.has(id) && NUM_RE.test(v)) { const rest = v.replace(NUM_RE, "").trim(); if (rest) nicks[id] = rest; else delete nicks[id]; }
      for (const id of Object.keys(man)) if (!sel.has(id)) delete man[id];
      store.set(key("numManual"), man);
    } else if (!list.length) return;
    const used = new Set(Object.values(man).filter((n) => n > 0));
    let next = 1;
    list.forEach((b) => {
      const rest = String(nickOf(b.id) || "").replace(NUM_RE, "").trim();
      let n = 0;
      if (!remove) {
        if (b.id in man) n = man[b.id]; // 自分でえらんだ番号は、そのまま
        else { while (used.has(next)) next++; n = next++; } // 学校から近い順に、あいている番号を
      }
      const v = n > 0 ? circled(n) + (rest ? " " + rest : "") : rest;
      if (v) nicks[b.id] = v; else delete nicks[b.id];
      if (S.nicksShared) delete S.nicksShared[b.id];
    });
    S.nicks = nicks; store.set(key("boreNick"), nicks);
    buildBores(); applyVisibility(); S.dcDirty = true; if (S.section) openSectionSheet();
    if (quiet) return;
    flashHint(remove ? "🔢 番号を外しました" : "🔢 えらんだ柱 " + list.length + "本に、学校から近い順に番号をつけました");
  }
  /** くわしい柱状図から、番号を自分でえらぶ（n＝番号、0＝番号なし、null＝自動にまかせる） */
  function setBoreNum(id, n) {
    const man = numManual(), nicks = store.get(key("boreNick"), {});
    if (n == null) delete man[id];
    else {
      // 同じ番号の柱があれば、その柱と番号を入れかえる
      if (n > 0) {
        const mine = numOf(nicks[id]);
        for (const [k, v] of Object.entries(nicks)) if (k !== id && numOf(v) === n) {
          const rest = v.replace(NUM_RE, "").trim(), sw = mine > 0 ? circled(mine) + (rest ? " " + rest : "") : rest;
          if (sw) nicks[k] = sw; else delete nicks[k];
          if (k in man || !store.get("chisou3d:autoNum", false)) man[k] = mine; else delete man[k]; // 自動の柱は、自動のまま（あいた番号に入る）
        }
      }
      man[id] = n;
      const rest = String(nicks[id] || "").replace(NUM_RE, "").trim(), v = n > 0 ? circled(n) + (rest ? " " + rest : "") : rest;
      if (v) nicks[id] = v; else delete nicks[id];
    }
    store.set(key("numManual"), man); S.nicks = nicks; store.set(key("boreNick"), nicks);
    if (store.get("chisou3d:autoNum", false)) numberSelected(false, true); else { buildBores(); applyVisibility(); S.dcDirty = true; if (S.section) openSectionSheet(); }
  }
  // ---------- 🖨 えらんだ柱状図を、1本ずつA4の1ページにして、1つのPDFにまとめる ----------
  //  柱状図の絵（画面と同じ）を画像にして、PDFのページに1枚ずつはる（PDFは自前で作る。外のサービスには送らない）
  const xmlEscP = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  function boreSvgImage(svg, w, h) {
    return new Promise((ok, ng) => {
      const img = new Image();
      img.onload = () => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h); ok(cv); };
      img.onerror = () => ng(new Error("柱状図の絵を作れませんでした"));
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  }
  async function borePdfPage(b, i, n) {
    const PW = 1240, PH = 1754, FONT = '"Hiragino Kaku Gothic ProN","Hiragino Sans","BIZ UDPGothic","Meiryo",sans-serif';
    const col = boreColumnSvg(b), nk = nickOf(b.id);
    const areaW = 1080, areaH = 1330, k = Math.min(areaW / col.W, areaH / col.H), cw = col.W * k, ch = col.H * k;
    const elevTxt = isNaN(b.elev) ? "不明" : b.elev.toFixed(1) + "m";
    let y = 96, svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + PW + '" height="' + PH + '" viewBox="0 0 ' + PW + " " + PH + '" font-family=\'' + FONT + '\'>' +
      C.Pattern.svgDefs() + '<rect width="100%" height="100%" fill="#fff"/>';
    svg += '<text x="1160" y="60" font-size="22" text-anchor="end" fill="#888">' + (i + 1) + " / " + n + "</text>";
    const nkm = nk.match(NUM_SPLIT);
    if (nkm) { y += 30; svg += '<text x="80" y="' + y + '" font-size="110" font-weight="bold" fill="#c62828">' + xmlEscP(nkm[1]) + '<tspan font-size="52" fill="#1f5f73" dx="20">' + xmlEscP(nkm[2]) + "</tspan></text>"; y += 64; }
    else if (nk) { svg += '<text x="80" y="' + y + '" font-size="52" font-weight="bold" fill="#1f5f73">' + xmlEscP(nk) + "</text>"; y += 56; }
    svg += '<text x="80" y="' + y + '" font-size="' + (nk ? 30 : 44) + '" font-weight="bold" fill="#1f2a33">' + xmlEscP(b.name.length > 34 ? b.name.slice(0, 33) + "…" : b.name) + "</text>"; y += 56;
    svg += '<text x="80" y="' + y + '" font-size="30" fill="#1f2a33">地面の標高：<tspan font-weight="bold">' + elevTxt + "</tspan>　掘った深さ：" + b.depth.toFixed(1) + "m" + (S.straw ? "　ストロー：" + (S.strawScale || 5) + "mを1cm" : "") + "</text>";
    svg += '<line x1="80" y1="' + (y + 22) + '" x2="1160" y2="' + (y + 22) + '" stroke="#ccd5da" stroke-width="2"/>';
    const top = y + 50;
    svg += '<svg x="' + (80 + (areaW - cw) / 2) + '" y="' + top + '" width="' + cw + '" height="' + ch + '" viewBox="0 0 ' + col.W + " " + col.H + '">' + col.inner + "</svg>";
    svg += '<text x="80" y="1700" font-size="18" fill="#888">' + xmlEscP(S.site.title + "（3D土地模型）　出典：国土地盤情報データベース（国土地盤情報センター）") + "</text></svg>";
    return boreSvgImage(svg, PW, PH);
  }
  /** JPEGの画像を1ページに1枚ずつはった、A4のPDFを作る */
  function jpegPagesToPdf(jpegs) {
    const enc = new TextEncoder(), parts = [], offs = [];
    let len = 0;
    const put = (x) => { const u = typeof x === "string" ? enc.encode(x) : x; parts.push(u); len += u.length; };
    const obj = (n, body) => { offs[n] = len; put(n + " 0 obj\n"); for (const p of [].concat(body)) put(p); put("\nendobj\n"); };
    put("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
    const N = jpegs.length, pageIds = jpegs.map((_, i) => 3 + i * 3);
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, "<< /Type /Pages /Kids [" + pageIds.map((id) => id + " 0 R").join(" ") + "] /Count " + N + " >>");
    jpegs.forEach((j, i) => {
      const pid = pageIds[i], cid = pid + 1, iid = pid + 2, content = "q 595.28 0 0 841.89 0 0 cm /Im0 Do Q";
      obj(pid, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 " + iid + " 0 R >> >> /Contents " + cid + " 0 R >>");
      obj(cid, ["<< /Length " + content.length + " >>\nstream\n", content, "\nendstream"]);
      obj(iid, ["<< /Type /XObject /Subtype /Image /Width " + j.w + " /Height " + j.h + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + j.bytes.length + " >>\nstream\n", j.bytes, "\nendstream"]);
    });
    const xref = len, total = 3 + N * 3;
    let x = "xref\n0 " + total + "\n0000000000 65535 f \n";
    for (let n = 1; n < total; n++) x += String(offs[n]).padStart(10, "0") + " 00000 n \n";
    put(x + "trailer\n<< /Size " + total + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
    return new Blob(parts, { type: "application/pdf" });
  }
  async function makeBoresPdf(list) {
    if (!list.length) { flashHint("📍 先に柱をえらんでください"); return; }
    const jpegs = [];
    try {
      for (let i = 0; i < list.length; i++) {
        flashHint("🖨 PDFを作っています… " + (i + 1) + " / " + list.length);
        const cv = await borePdfPage(list[i], i, list.length);
        const bin = atob(cv.toDataURL("image/jpeg", 0.9).split(",")[1]), bytes = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
        jpegs.push({ w: cv.width, h: cv.height, bytes });
        await new Promise((r) => setTimeout(r, 0));
      }
    } catch (e) { alert("PDFを作れませんでした：" + e.message); return; }
    download("柱状図_" + S.site.title + "_" + list.length + "本_" + stamp() + ".pdf", jpegPagesToPdf(jpegs), "application/pdf");
    flashHint("🖨 柱状図 " + list.length + "本のPDFを作りました（A4・1本1ページ）");
  }
  function showSelectedList() {
    const list = selectedBoreList();
    if (!list.length) { flashHint("📍 まだ柱をえらんでいません"); return; }
    const row = (b, i) => [i + 1, withNick(b), isNaN(b.elev) ? "" : b.elev.toFixed(1), b.depth.toFixed(1), (+b.lat).toFixed(6), (+b.lon).toFixed(6), b.source || ""];
    let html = "<h3>📋 えらんだ柱の一覧（" + list.length + "本）</h3>" +
      '<p class="hint">名前を押すと、その柱状図が開きます。' + (S.onlyOn ? "番号は、3Dプリンター用データの「地点1・2…」と同じです。" : "☰パネルで「えらんだ柱だけ」にすると、番号が3Dプリンター用データの「地点1・2…」と同じになります。") + "</p>" +
      '<table class="sellist"><tr><th>番号</th><th>柱状図の名前</th><th>地面の標高</th><th>深さ</th></tr>' +
      list.map((b, i) => "<tr><td>" + (i + 1) + '</td><td><a href="#" data-go="' + esc(b.id) + '">' + (nickOf(b.id) ? "<b>🏷 " + esc(nickOf(b.id)) + "</b><br>" : "") + esc(b.name) + "</a></td><td>" + (isNaN(b.elev) ? "−" : b.elev.toFixed(1) + "m") + "</td><td>" + b.depth.toFixed(1) + "m</td></tr>").join("") + "</table>" +
      (S.teacher && !S.kid ? '<div class="actions"><button type="button" id="slNum">🔢 学校から近い順に番号をつける（①②…）</button><button type="button" id="slNumOff">番号を外す</button></div>' : "") +
      '<div class="actions"><button type="button" id="slPdf" class="primary">🖨 柱状図をA4のPDFにする（1本1ページ・' + list.length + "ページ）</button>" + '<button type="button" id="slCopy">📋 名前をコピー</button><button type="button" id="slCsv">💾 表をファイルに保存（Excelで開ける）</button></div>';
    openDetail(html);
    $("detailBody").querySelectorAll("[data-go]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); const b = list.find((x) => x.id === a.dataset.go); if (b) { focusOn(b.x, b.z, groundAt(b.x, b.z)); showBore(b.id); } }));
    $("slPdf").onclick = () => makeBoresPdf(list);
    if ($("slNum")) {
      $("slNum").onclick = () => { if (!confirm("えらんだ柱 " + list.length + " 本に、学校（模型のまん中）から近い順に「①②…」をつけますか？\nつけた名前がある柱は、その前に番号が入ります。")) return; numberSelected(false); showSelectedList(); };
      $("slNumOff").onclick = () => { numberSelected(true); showSelectedList(); };
    }
    $("slCopy").onclick = async () => {
      const txt = list.map((b, i) => (i + 1) + "　" + withNick(b)).join("\n");
      try { await navigator.clipboard.writeText(txt); flashHint("📋 " + list.length + "本の名前をコピーしました"); } catch (e) { prompt("これをコピーしてください", txt); }
    };
    $("slCsv").onclick = () => {
      const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
      const csv = "\ufeff" + [["番号", "柱状図の名前", "地面の標高(m)", "深さ(m)", "緯度", "経度", "出典"]].concat(list.map(row)).map((r) => r.map(q).join(",")).join("\r\n");
      download("えらんだ柱の一覧-" + S.site.title + "-" + stamp() + ".csv", csv, "text/csv");
    };
  }
  function startBoreSelect() {
    if (S.mode !== "view") setMode("view");
    S.boreSel = new Set(S.onlySel || []);
    applyShowOnlyList(); buildBores(); applyVisibility();
    $("selBar").classList.remove("hidden");
    updateSelBar();
    setHint("📍 模型に表示したい柱の旗（🔍や●）をタップ。もう一度タップで外れます");
  }
  function updateSelBar() { $("selInfo").textContent = "📍 表示する柱をタップ（" + S.boreSel.size + "本えらび中）"; $("selOk").disabled = !S.boreSel.size; }
  function endBoreSelect(ok) {
    if (ok) {
      S.onlySel = S.boreSel.size ? new Set(S.boreSel) : null;
      S.onlyOn = !!S.onlySel;
      S.showOnly = S.onlyOn ? S.onlySel : null;
      saveSel();
    }
    S.boreSel = null;
    $("selBar").classList.add("hidden");
    applyShowOnlyList(); buildBores(); applyVisibility(); updateOnlyBoresUI();
    if (S.section) openSectionSheet();
    setHint(modeHint());
  }
  /** くわしい柱状図の画面から、えらんだ柱に入れる・外す */
  function toggleOnlySel(id) {
    if (S.boreSel) { S.boreSel.has(id) ? S.boreSel.delete(id) : S.boreSel.add(id); buildBores(); updateSelBar(); return; }
    const sel = S.onlySel ? new Set(S.onlySel) : new Set();
    const adding = !sel.has(id);
    if (!adding && !confirm("この柱を、えらんだ柱から外しますか？")) return;
    adding ? sel.add(id) : sel.delete(id);
    S.onlySel = sel.size ? sel : null;
    if (!S.onlySel) S.onlyOn = false; // 全部外したら、全部の柱の表示にもどす
    S.showOnly = S.onlyOn ? S.onlySel : null;
    saveSel();
    applyShowOnlyList(); buildBores(); updateOnlyBoresUI();
    flashHint(adding ? "📍 えらんだ柱に入れました（" + sel.size + "本）" + (S.onlyOn ? "" : "。☰パネルの「えらんだ柱だけ」で、えらんだ柱だけを表示できます") : "えらんだ柱から外しました（" + sel.size + "本）");
  }
  /** 「全部の柱」と「えらんだ柱だけ」を切りかえる（えらんだ柱は消さない） */
  function setOnlyOn(on) {
    if (!S.onlySel || !S.onlySel.size) return;
    S.onlyOn = on; S.showOnly = on ? S.onlySel : null;
    if (!S.kidOnly) store.set(key("showOnlyOn"), on);
    applyShowOnlyList(); buildBores(); updateOnlyBoresUI();
    if (S.section) openSectionSheet();
  }
  function clearShowOnly() {
    S.showOnly = null; S.onlySel = null; S.onlyOn = false; saveSel();
    applyShowOnlyList(); buildBores(); updateOnlyBoresUI();
    if (S.section) openSectionSheet();
  }
  function setBoreMark(id, color) {
    if (color) S.boreMarks[id] = color; else delete S.boreMarks[id];
    store.set(key("boreMarks"), S.boreMarks);
    buildBores();
    if (S.section) openSectionSheet();
  }
  /** 旗に出す短い名前（長い名前は、くわしい画面で全部見られる） */
  function shortName(n) { return n.length > 12 ? n.slice(0, 11) + "…" : n; }
  /** 模型の旗の名前：切らずに、12文字ごとに折り返して全部出す */
  function fullName(n) { return wrapText(String(n).trim(), 12); }
  // ---------- 柱状図につける名前（先生が自由につける。元の名前の上に出す） ----------
  //  この端末に残す。配るリンク・先生に共有するリンクにも入る（子どもはその画面の間だけ）
  function nickOf(id) { const n = (S.nicksShared && S.nicksShared[id]) || (S.nicks || {})[id]; return n ? String(n) : ""; }
  const withNick = (b) => { const n = nickOf(b.id); return n ? n + "（" + b.name + "）" : b.name; };
  function setNick(id, name) {
    S.nicks = store.get(key("boreNick"), {});
    name = String(name || "").trim().slice(0, 30);
    if (name) S.nicks[id] = name; else delete S.nicks[id];
    if (S.nicksShared) delete S.nicksShared[id];
    store.set(key("boreNick"), S.nicks);
    buildBores(); applyVisibility(); S.dcDirty = true;
    if (S.section) openSectionSheet();
  }

  // ---------- 目印（学校・駅など） ----------
  function buildLabels() {
    disposeGroup(groups.labels);
    for (const lm of S.site.landmarks || []) {
      const p = S.frame.toLocal(lm.lat, lm.lon);
      if (Math.abs(p.x) > S.site.half || Math.abs(p.z) > S.site.half) continue;
      const y = groundAt(p.x, p.z) * S.ve;
      const top = y + (lm.main ? 110 : 80);
      const grp = new THREE.Group();
      grp.add(pinLine(p.x, p.z, y, top, 0x1f2a33));
      const lab = makeLabel((lm.icon || "📍") + " " + lm.name, { size: lm.main ? 18 : 15, bold: !!lm.main, bg: lm.main ? "#ffffff" : "rgba(255,255,255,0.9)" });
      lab.userData.dc = lm.main ? 0 : 2;
      lab.position.set(p.x, top, p.z);
      grp.add(lab);
      groups.labels.add(grp);
    }
    if (S.autoMarksOn) for (const m of visibleAutoMarks()) {
      const y = groundAt(m.x, m.z) * S.ve, top = y + 50;
      const grp = new THREE.Group();
      grp.add(pinLine(m.x, m.z, y, top, 0x5a6873));
      const lab = makeLabel(m.icon + " " + m.name, { size: 12, bg: "rgba(255,255,255,0.88)", border: "rgba(0,0,0,0.18)" });
      lab.userData.dc = 3 + (m.pri || 3) * 0.5; // 駅・学校ほど だいじ
      lab.position.set(m.x, top, m.z);
      grp.add(lab);
      groups.labels.add(grp);
    }
    applyVisibility();
  }

  // ---------- まわりの目印（OpenStreetMap） ----------
  const MARK_KINDS = [
    { test: (t) => t.railway === "station" || t.public_transport === "station", icon: "🚉", pri: 1 },
    { test: (t) => t.amenity === "school", icon: "🏫", pri: 2 },
    { test: (t) => t.amenity === "townhall", icon: "🏛️", pri: 2 },
    { test: (t) => t.amenity === "library", icon: "📚", pri: 3 },
    { test: (t) => t.amenity === "community_centre", icon: "🏠", pri: 3 },
    { test: (t) => t.amenity === "hospital", icon: "🏥", pri: 3 },
    { test: (t) => t.amenity === "police", icon: "🚓", pri: 3 },
    { test: (t) => t.amenity === "fire_station", icon: "🚒", pri: 3 },
    { test: (t) => t.amenity === "post_office", icon: "📮", pri: 4 },
    { test: (t) => t.amenity === "kindergarten", icon: "🧸", pri: 5 },
    { test: (t) => t.leisure === "park", icon: "🌳", pri: 4 },
  ];
  async function loadAutoMarks() {
    // まず国土地理院の地図の文字（注記）から。だめならOpenStreetMapから
    const kg = key("gsimarks:" + S.site.half);
    const cg = store.get(kg, null);
    if (cg && Date.now() - cg.t < 90 * 86400000) { S.marksSource = "gsi"; return cg.list; }
    try {
      const list = await C.MVT.gsiMarks(S.frame, S.site.half);
      if (list.length) { store.set(kg, { t: Date.now(), list }); S.marksSource = "gsi"; return list; }
    } catch (e) { /* OpenStreetMapへ */ }
    const k = key("osm:" + S.site.half);
    const cached = store.get(k, null);
    if (cached && Date.now() - cached.t < 30 * 86400000) return cached.list;
    const h = S.site.half;
    const sw = S.frame.toLatLon(-h, h), ne = S.frame.toLatLon(h, -h);
    const bb = [sw.lat, sw.lon, ne.lat, ne.lon].map((v) => v.toFixed(5)).join(",");
    const q = '[out:json][timeout:25];(nwr["railway"="station"]["name"](' + bb + ');nwr["public_transport"="station"]["name"](' + bb + ');' +
      'nwr["amenity"~"^(school|kindergarten|library|townhall|community_centre|hospital|police|fire_station|post_office)$"]["name"](' + bb + ');' +
      'nwr["leisure"="park"]["name"](' + bb + '););out tags center bb;';
    for (const ep of ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]) {
      try {
        const r = await fetch(ep, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
        if (!r.ok) continue;
        const js = await r.json();
        const list = [];
        for (const e of js.elements || []) {
          const t = e.tags || {};
          const kind = MARK_KINDS.find((m) => m.test(t));
          if (!kind) continue;
          const lat = e.lat != null ? e.lat : e.center && e.center.lat, lon = e.lon != null ? e.lon : e.center && e.center.lon;
          if (lat == null) continue;
          let area = 0;
          if (e.bounds) area = (e.bounds.maxlat - e.bounds.minlat) * 111000 * (e.bounds.maxlon - e.bounds.minlon) * 91000;
          if (kind.icon === "🌳" && area < 3000) continue; // 小さな公園は省く
          list.push({ name: t.name, icon: kind.icon, pri: kind.pri, lat, lon, area });
        }
        store.set(k, { t: Date.now(), list });
        return list;
      } catch (e) { /* 次のサーバーを試す */ }
    }
    return null;
  }
  /** 公園・公共施設を OpenStreetMap からおぎなう（1か月おぼえておく） */
  async function loadOsmExtra() {
    const k = key("osmx2:" + S.site.half);
    const cached = store.get(k, null);
    if (cached && Date.now() - cached.t < 30 * 86400000) return cached.list;
    const h = S.site.half;
    const sw = S.frame.toLatLon(-h, h), ne = S.frame.toLatLon(h, -h);
    const bb = [sw.lat, sw.lon, ne.lat, ne.lon].map((v) => v.toFixed(5)).join(",");
    const q = '[out:json][timeout:25];(nwr["leisure"~"^(park|garden|nature_reserve)$"]["name"](' + bb + ');nwr["amenity"~"^(townhall|library|community_centre|hospital)$"]["name"](' + bb + ');nwr["leisure"="sports_centre"]["name"](' + bb + '););out tags center bb;';
    for (const ep of ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]) {
      try {
        const r = await fetch(ep, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
        if (!r.ok) continue;
        const js = await r.json(), list = [];
        for (const e of js.elements || []) {
          const t = e.tags || {};
          const lat = e.lat != null ? e.lat : e.center && e.center.lat, lon = e.lon != null ? e.lon : e.center && e.center.lon;
          if (lat == null || !t.name) continue;
          let area = 0;
          if (e.bounds) area = (e.bounds.maxlat - e.bounds.minlat) * 111000 * (e.bounds.maxlon - e.bounds.minlon) * 91000;
          let icon, pri;
          if (t.leisure) { if (e.bounds && area < 800) continue; icon = "🌳"; pri = 2; } // 点だけの公園も入れる。とても小さい広場は省く
          else if (t.amenity === "hospital") { icon = "🏥"; pri = 3; }
          else if (t.amenity === "townhall") { icon = "🏛️"; pri = 2; }
          else if (t.amenity === "library") { icon = "📚"; pri = 3; }
          else if (t.amenity === "community_centre") { icon = "🏠"; pri = 3; }
          else { icon = "🏟️"; pri = 3; }
          list.push({ name: t.name, icon, pri, lat, lon, area });
        }
        store.set(k, { t: Date.now(), list });
        return list;
      } catch (e) { /* 次のサーバー */ }
    }
    return null;
  }
  // 目印の種類
  const MARK_CATS = [
    { id: "station", name: "🚉 駅", icons: ["🚉"], on: true },
    { id: "school", name: "🏫 学校", icons: ["🏫", "🎓"], on: true },
    { id: "park", name: "🌳 公園・緑地", icons: ["🌳", "🌲"], on: true },
    { id: "public", name: "🏛️ 公共施設", icons: ["🏛️", "📚", "🏠", "🏟️"], on: true },
    { id: "safety", name: "🚒 消防・警察", icons: ["🚒", "🚓"], on: false },
    { id: "hospital", name: "🏥 病院", icons: ["🏥"], on: false },
    { id: "post", name: "📮 郵便局", icons: ["📮"], on: false },
    { id: "history", name: "⛩️ 寺・神社・史跡", icons: ["🛕", "⛩️", "🏺"], on: false },
  ];
  function markCatOn() {
    const saved = store.get("chisou3d:markCats", null);
    const on = new Set();
    for (const c of MARK_CATS) if (saved ? saved.includes(c.id) : c.on) c.icons.forEach((i) => on.add(i));
    return on;
  }
  function buildMarkCats() {
    const box = $("markCats");
    if (!box) return;
    const saved = store.get("chisou3d:markCats", null);
    const counts = {};
    for (const m of S.autoMarks || []) counts[m.icon] = (counts[m.icon] || 0) + 1;
    box.innerHTML = MARK_CATS.map((c) => {
      const n = c.icons.reduce((a, i) => a + (counts[i] || 0), 0);
      const on = saved ? saved.includes(c.id) : c.on;
      return '<label class="chip' + (on ? "" : " off") + '"><input type="checkbox" data-cat="' + c.id + '"' + (on ? " checked" : "") + "> " + c.name + (S.autoMarks ? "<small>" + n + "</small>" : "") + "</label>";
    }).join("");
    box.querySelectorAll("input").forEach((el) => (el.onchange = () => {
      const ids = [...box.querySelectorAll("input")].filter((x) => x.checked).map((x) => x.dataset.cat);
      store.set("chisou3d:markCats", ids);
      if (ids.length && !S.autoMarksOn) { $("chkAutoMarks").checked = true; S.autoMarksOn = true; store.set("chisou3d:autoMarks", true); }
      // 「名前・目印」が外れていると何も出ないので、いっしょにオンにする
      if (ids.length && !S.labels) { $("chkLabels").checked = true; $("chkLabels").dispatchEvent(new Event("change")); flashHint("「名前・目印」もオンにしました"); }
      buildMarkCats();
      buildLabels();
    }));
  }
  /** 重なって読めなくならないよう、近すぎる目印は大事な方だけ残す */
  function visibleAutoMarks() {
    if (!S.autoMarks) return [];
    const onIcons = markCatOn();
    const nCats = MARK_CATS.filter((c) => c.icons.some((i) => onIcons.has(i))).length;
    // えらんだ種類が少ないときは、近くても多めに出す
    // 近すぎる目印は省く（えらんだ種類が少ないほど、近くても出す）
    const minD = Math.max(60, S.site.half * (nCats <= 1 ? 0.025 : nCats <= 2 ? 0.045 : 0.07));
    const placed = (S.site.landmarks || []).map((l) => Object.assign({ name: l.name }, S.frame.toLocal(l.lat, l.lon)));
    const out = [];
    const list = S.autoMarks.filter((m) => m.icon !== "🌊" && onIcons.has(m.icon)).sort((a, b) => a.pri - b.pri || (b.area || 0) - (a.area || 0));
    for (const m of list) {
      const p = S.frame.toLocal(m.lat, m.lon);
      if (Math.abs(p.x) > S.site.half || Math.abs(p.z) > S.site.half) continue;
      if (placed.some((q) => q.name === m.name || Math.hypot(q.x - p.x, q.z - p.z) < minD)) continue;
      const mk = { name: m.name, icon: m.icon, x: p.x, z: p.z };
      placed.push(mk); out.push(mk);
      if (out.length >= (nCats <= 2 ? 100 : 70)) break;
    }
    return out;
  }

  // ---------- 半径の円 ----------
  function buildRing() {
    disposeGroup(groups.ring);
    const r = S.site.half, pts = [];
    for (let a = 0; a <= 360; a += 2) {
      const x = r * Math.cos((a * Math.PI) / 180), z = r * Math.sin((a * Math.PI) / 180);
      pts.push(new THREE.Vector3(x, surfaceAt(x * 0.999, z * 0.999) * S.ve + 3, z));
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), clipMat(new THREE.LineDashedMaterial({ color: 0xd0342c, dashSize: 25, gapSize: 15, linewidth: 2 })));
    line.computeLineDistances();
    groups.ring.add(line);
    applyVisibility();
  }

  // ---------- 川 ----------
  /** 国土地理院の「河川中心線」を読み込む。取れないときは地形から水の通り道を計算する */
  async function loadRivers() {
    if (S.rivers) return S.rivers;
    const z = 16, half = S.site.half;
    const a = S.frame.toPixel(-half, -half, z), b = S.frame.toPixel(half, half, z);
    const jobs = [];
    const lines = [];
    for (let ty = Math.floor(a.y / 256); ty <= Math.floor(b.y / 256); ty++) {
      for (let tx = Math.floor(a.x / 256); tx <= Math.floor(b.x / 256); tx++) {
        jobs.push(fetch("https://cyberjapandata.gsi.go.jp/xyz/experimental_rvrcl/" + z + "/" + tx + "/" + ty + ".geojson")
          .then((r) => (r.ok ? r.json() : null)).catch(() => null).then((gj) => {
            if (!gj || !gj.features) return;
            for (const f of gj.features) {
              const g = f.geometry, pr = f.properties || {};
              if (!g) continue;
              const nameKey = Object.keys(pr).find((k) => /name|名称|rvrnm|nm$/i.test(k));
              const name = nameKey ? String(pr[nameKey] || "") : "";
              const parts = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
              const major = /河川中心線/.test(pr.type || "") || !!pr.rivCtg; // 細河川（小さな水路）以外
              for (const c of parts) lines.push({ name, major, pts: c.map(([lon, lat]) => S.frame.toLocal(lat, lon)) });
            }
          }));
      }
    }
    await Promise.all(jobs);
    S.riverSource = lines.length ? "gsi" : "flow";
    S.rivers = lines.length ? mergeLines(lines) : flowLines();
    return S.rivers;
  }
  /** タイルの境目で切れた線を、名前ごとにつなぐ（ラベル用） */
  function mergeLines(lines) { return lines.filter((l) => l.pts.length > 1); }
  /** 地形から「水が集まって流れる道」を計算する（D8法：いちばん低い となりへ水が流れると考える） */
  function flowLines() {
    const n = S.grid.n, N = (n + 1) * (n + 1), g = S.grid.ground;
    const down = new Int32Array(N).fill(-1), acc = new Float32Array(N).fill(1);
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const k = j * (n + 1) + i;
      let best = -1, drop = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii > n || jj > n) continue;
        const kk = jj * (n + 1) + ii, d = (g[k] - g[kk]) / Math.hypot(di, dj);
        if (d > drop) { drop = d; best = kk; }
      }
      down[k] = best;
    }
    const order = Array.from({ length: N }, (_, k) => k).sort((x, y) => g[y] - g[x]);
    for (const k of order) if (down[k] >= 0) acc[down[k]] += acc[k];
    const Tmajor = N / 12;
    const T = N / 60; // これより多くの水が集まる所を「水の通り道」とする
    const lines = [];
    const xz = (k) => ({ x: -S.grid.half + (k % (n + 1)) * S.grid.step, z: -S.grid.half + Math.floor(k / (n + 1)) * S.grid.step });
    for (let k = 0; k < N; k++) if (acc[k] >= T && down[k] >= 0) lines.push({ name: "", major: acc[k] >= Tmajor, pts: [xz(k), xz(down[k])] });
    return lines;
  }
  // ---------- 線路（地図によくある表し方：JRは白黒の線、JR以外は はしごの線） ----------
  async function buildRails() {
    if (S.showRails && !S.rails) {
      flashHint("🚃 線路のデータを読み込み中…");
      try {
        const list = await C.MVT.gsiRails(S.frame, S.site.half);
        S.rails = list.map((l) => ({ jr: l.jr, tunnel: l.tunnel, pts: l.pts.map((p) => S.frame.toLocal(p.lat, p.lon)) })).filter((l) => l.pts.length > 1);
      } catch (e) { S.rails = []; }
      if (!S.rails.length) flashHint("🚃 線路のデータを読み込めませんでした（インターネットにつながっているか確かめてください）");
    }
    $("railLegend").classList.toggle("hidden", !(S.showRails && S.rails && S.rails.length));
    applyTexture();
  }
  async function buildRivers() {
    disposeGroup(groups.rivers);
    if (!S.showRivers) { if (S.texRiv) { S.texRiv = false; applyTexture(); } return; }
    if (!S.rivers) {
      flashHint("🌊 川のデータを読み込み中…");
      await loadRivers();
      if (!S.showRivers) return;
      disposeGroup(groups.rivers);
      if (S.riverSource === "flow") flashHint("🌊 地理院の川のデータが読めなかったので、地形から計算した「水の通り道」を表示しています");
    }
    if (!S.texRiv) { S.texRiv = true; applyTexture(); } // ふだんは地図の画像にかく
    // 地層をはがしている間は地図の画像が出ないので、帯（ポリゴン）でかく
    const w = Math.max(16, S.site.half * 0.02), ve = S.ve, lift = 2 + ve * 1.2, ribbons = S.peel > 0;
    const pos = [], posOut = [];
    const named = {};
    for (const l0 of S.rivers) {
      // 長い区間は細かく分けて、地面の高さに沿わせる（地面にうもれないように）
      const step = Math.max(6, S.grid.step * 0.6), pts = [];
      for (let i = 0; i < l0.pts.length - 1; i++) {
        const a = l0.pts[i], b = l0.pts[i + 1], k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
        for (let j = 0; j < k; j++) pts.push({ x: a.x + ((b.x - a.x) * j) / k, z: a.z + ((b.z - a.z) * j) / k });
      }
      pts.push(l0.pts[l0.pts.length - 1]);
      const l = { name: l0.name, major: l0.major, pts };
      if (ribbons) {
        const ww = l.major ? w : w * 0.45;
        let run = [];
        const flush = () => { stripInto(posOut, run, ww * 0.85, -0.3); stripInto(pos, run, ww / 2, 0); run = []; };
        for (const p of pts) {
          if (Math.abs(p.x) > S.site.half || Math.abs(p.z) > S.site.half) { flush(); continue; }
          run.push({ x: p.x, y: surfaceAt(p.x, p.z) * ve + lift, z: p.z });
        }
        flush();
      }
      for (let i = 0; i < l.pts.length - 1; i++) {
        const p = l.pts[i], q = l.pts[i + 1];
        if (Math.abs(p.x) > S.site.half || Math.abs(p.z) > S.site.half || Math.abs(q.x) > S.site.half || Math.abs(q.z) > S.site.half) continue;
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        if (len < 0.01) continue;
        const ux = (q.x - p.x) / len, uz = (q.z - p.z) / len;
        const yp = surfaceAt(p.x, p.z) * ve + lift, yq = surfaceAt(q.x, q.z) * ve + lift;
        const quad = (arr, hw, dy, ext) => {
          const nx = -uz * hw, nz = ux * hw, ex = ux * ext, ez = uz * ext;
          const v = [[p.x - ex + nx, yp + dy, p.z - ez + nz], [q.x + ex + nx, yq + dy, q.z + ez + nz], [q.x + ex - nx, yq + dy, q.z + ez - nz], [p.x - ex - nx, yp + dy, p.z - ez - nz]];
          for (const t of [0, 1, 2, 0, 2, 3]) arr.push(...v[t]);
        };
        const ww = l.major ? w : w * 0.45; // 小さな水路は細く
        void quad; void ww;
        if (l.name) (named[l.name] = named[l.name] || []).push({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, len });
      }
    }
    const mk = (arr, color, order) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      const mesh = new THREE.Mesh(geo, clipMat(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: order === 4 ? -12 : -4, polygonOffsetUnits: order === 4 ? -12 : -4, depthWrite: order === 4 })));
      mesh.renderOrder = order;
      return mesh;
    };
    if (ribbons) groups.rivers.add(mk(posOut, 0xffffff, 3), mk(pos, 0x0050ff, 4));
    // 川の名前：地図の文字（注記）に川の名前があれば、その場所に出す
    for (const m of S.site.mapMarks || []) {
      if (m.icon !== "🌊") continue;
      const p = S.frame.toLocal(m.lat, m.lon);
      if (Math.abs(p.x) > S.site.half || Math.abs(p.z) > S.site.half) continue;
      const lab = makeLabel("🌊 " + m.name, { bg: "#0050ff", color: "#fff", bold: true, size: 17 });
      lab.position.set(p.x, surfaceAt(p.x, p.z) * ve + 30, p.z);
      groups.rivers.add(lab);
    }
    // 川の名前：いちばん長く流れている所の真ん中あたり
    for (const name in named) {
      const segs = named[name];
      const total = segs.reduce((a, b) => a + b.len, 0);
      if (total < 150) continue;
      const mid = segs[Math.floor(segs.length / 2)];
      const lab = makeLabel("🌊 " + name, { bg: "#0050ff", color: "#fff", bold: true, size: 17 });
      lab.position.set(mid.x, surfaceAt(mid.x, mid.z) * ve + 25, mid.z);
      groups.rivers.add(lab);
    }
  }
  // ---------- 谷戸（横浜市）：「谷戸のヨコハマ」データセット ----------
  /** この模型の中にある谷戸（線は模型の座標に直しておく） */
  function yatoList() {
    if (S.yato) return S.yato;
    const lim = S.site.half * 1.05;
    S.yato = [];
    for (const y of C.YATO || []) {
      const lines = y.l.map((l) => l.map(([lon, lat]) => S.frame.toLocal(lat, lon)));
      if (lines.some((l) => l.some((p) => Math.abs(p.x) < lim && Math.abs(p.z) < lim))) S.yato.push(Object.assign({}, y, { lines }));
    }
    return S.yato;
  }
  function buildYato() {
    disposeGroup(groups.yato);
    if (S.texYato !== !!S.showYato) { S.texYato = !!S.showYato; if (S.mapCanvas) applyTexture(); }
    if (!S.showYato) return;
    const ribbons = S.peel > 0;
    const half = S.site.half, ve = S.ve, lift = 1.5 + ve * 1.0, w = Math.max(12, half * 0.014);
    const pos = [], posOut = [];
    const inside = (p) => Math.abs(p.x) <= half && Math.abs(p.z) <= half;
    for (const y of yatoList()) {
      let best = null, bestLen = 0;
      for (const l0 of y.lines) {
        const step = Math.max(6, S.grid.step * 0.6), pts = [];
        for (let i = 0; i < l0.length - 1; i++) {
          const a = l0[i], b = l0[i + 1], k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / step));
          for (let j = 0; j < k; j++) pts.push({ x: a.x + ((b.x - a.x) * j) / k, z: a.z + ((b.z - a.z) * j) / k });
        }
        pts.push(l0[l0.length - 1]);
        if (ribbons) {
          let run = [];
          const flush = () => { stripInto(posOut, run, w * 0.8, -0.3); stripInto(pos, run, w / 2, 0); run = []; };
          for (const p of pts) { if (!inside(p)) { flush(); continue; } run.push({ x: p.x, y: surfaceAt(p.x, p.z) * ve + lift, z: p.z }); }
          flush();
        }
        let len = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const p = pts[i], q = pts[i + 1];
          if (!inside(p) || !inside(q)) continue;
          const d = Math.hypot(q.x - p.x, q.z - p.z);
          if (d < 0.01) continue;
          len += d;
          const ux = (q.x - p.x) / d, uz = (q.z - p.z) / d;
          const yp = surfaceAt(p.x, p.z) * ve + lift, yq = surfaceAt(q.x, q.z) * ve + lift;
          const quad = (arr, hw, dy, ext) => {
            const nx = -uz * hw, nz = ux * hw, ex = ux * ext, ez = uz * ext;
            const v = [[p.x - ex + nx, yp + dy, p.z - ez + nz], [q.x + ex + nx, yq + dy, q.z + ez + nz], [q.x + ex - nx, yq + dy, q.z + ez - nz], [p.x - ex - nx, yp + dy, p.z - ez - nz]];
            for (const t of [0, 1, 2, 0, 2, 3]) arr.push(...v[t]);
          };
          void quad;
        }
        if (len > bestLen) {
          bestLen = len;
          const vis = pts.filter(inside);
          best = vis[Math.floor(vis.length / 2)];
        }
      }
      if (best) {
        const lab = makeLabel("〰 " + y.n, { bg: "#0f8f86", color: "#fff", bold: true, size: 15 });
        lab.position.set(best.x, surfaceAt(best.x, best.z) * ve + 22, best.z);
        lab.userData.pick = { type: "yato", id: y.id };
        groups.yato.add(lab);
      }
    }
    const mk = (arr, color, order) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
      const mesh = new THREE.Mesh(geo, clipMat(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: order === 4 ? -12 : -4, polygonOffsetUnits: order === 4 ? -12 : -4, depthWrite: order === 4 })));
      mesh.renderOrder = order;
      return mesh;
    };
    if (ribbons) groups.yato.add(mk(posOut, 0xffffff, 3), mk(pos, 0x14b8a6, 4));
  }
  function showYato(id) {
    const y = yatoList().find((v) => v.id === id);
    if (!y) return;
    const row = (k, v) => (v ? "<tr><th>" + k + "</th><td>" + v + "</td></tr>" : "");
    openDetail('<h3>〰 ' + esc(y.n) + (y.k ? '<small>（' + esc(y.k) + '）</small>' : "") + "</h3>" +
      '<p class="hint">谷戸（やと）は、丘の間に川がつくった、細長い小さな谷です。谷の底には、川が運んだやわらかい土砂（沖積層）がたまっていることが多く、昔は田んぼとして使われてきました。</p>' +
      '<table class="kv">' + row("場所", esc((y.ku || "") + " " + (y.cho || ""))) +
      row("江戸時代の村", esc(y.mura || "") + (y.koaza ? "（" + esc(y.koaza) + "）" : "")) +
      row("水が流れていく川", esc((y.r || []).slice().reverse().join(" → "))) +
      row("昔の本", y.s ? '<a href="' + esc(y.s) + '" target="_blank" rel="noopener">新編武蔵風土記稿（国立国会図書館）</a>' : "") + "</table>" +
      '<p class="hint">✂️ この谷戸を横切るように断面図を作成すると、谷の底に どんな地層があるか 確かめられます。</p>' +
      '<div class="meta">出典：<a href="https://yato.midoriit.com/" target="_blank" rel="noopener">谷戸のヨコハマ</a>（小池 隆・パブリックドメイン）</div>');
  }
  /** 断面の線と谷戸が交わる所 */
  function yatoCrossings(sec) {
    sec = sec || S.section;
    if (!S.showYato || !sec) return [];
    const out = [];
    for (const y of yatoList()) for (const l of y.lines) for (let i = 0; i < l.length - 1; i++) {
      const p = l[i], q = l[i + 1];
      for (const g of sec.segs) {
        const ex = g.ux * g.len, ez = g.uz * g.len, fx = q.x - p.x, fz = q.z - p.z;
        const den = ex * fz - ez * fx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((p.x - g.x) * fz - (p.z - g.z) * fx) / den, u = ((p.x - g.x) * ez - (p.z - g.z) * ex) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
          const d = g.d0 + t * g.len;
          if (!out.some((o) => Math.abs(o.d - d) < 25 && o.name === y.n)) out.push({ d, name: y.n });
        }
      }
    }
    return out;
  }
  /** 断面の線と川が交わる所 */
  function riverCrossings(sec) {
    sec = sec || S.section;
    if (!S.showRivers || !S.rivers || !sec) return [];
    const out = [];
    for (const l of S.rivers) for (let i = 0; i < l.pts.length - 1; i++) {
      const p = l.pts[i], q = l.pts[i + 1];
      for (const g of sec.segs) {
        const ex = g.ux * g.len, ez = g.uz * g.len, fx = q.x - p.x, fz = q.z - p.z;
        const den = ex * fz - ez * fx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((p.x - g.x) * fz - (p.z - g.z) * fx) / den, u = ((p.x - g.x) * ez - (p.z - g.z) * ex) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
          const d = g.d0 + t * g.len;
          if (!l.major && S.riverSource !== "flow") continue; // 断面図には大きい川だけ
          if (!out.some((o) => Math.abs(o.d - d) < (S.riverSource === "flow" ? 120 : 25))) {
            const x = g.x + g.ux * t * g.len, z = g.z + g.uz * t * g.len;
            let nm = l.name;
            for (const m of S.site.mapMarks || []) if (m.icon === "🌊") {
              const q = S.frame.toLocal(m.lat, m.lon);
              if (Math.hypot(q.x - x, q.z - z) < 900 && !nm) nm = m.name;
            }
            out.push({ d, name: nm || (S.riverSource === "flow" ? "水の通り道" : "川") });
          }
        }
      }
    }
    return out;
  }

  // ---------- 気づきメモ ----------
  /** 先生が配った写真メモ（公開版に入っているもの。消せない） */
  const pubNotes = () => {
    const pub = ((C.PUB_NOTES && C.PUB_NOTES[S.site.id]) || []).map((n) => Object.assign({ pub: true }, n));
    // リンクで送られてきた目印（写真なし）。公開版に同じものがあれば、そちら（写真つき）を使う
    for (const m of S.extraMarks || []) if (!pub.some((n) => n.id === m.id) && !S.notes.some((n) => n.id === m.id)) pub.push(Object.assign({ pub: true, kind: "mark" }, m));
    return pub;
  };
  const PHOTO_PATH = /^sites\/notes\/[\w-]+\/[\w-]+\.jpg$/;
  /** 柱状図につけた写真：公開版に入っているもの → この端末でつけたもの の順に */
  function borePhotoOf(id) {
    const loc = store.get(key("borePhotos"), {})[id];
    if (loc && /^data:image\/jpeg;/.test(loc.photo)) return Object.assign({ local: true }, loc);
    const pub = C.PUB_BORE_PHOTOS && C.PUB_BORE_PHOTOS[S.site.id] && C.PUB_BORE_PHOTOS[S.site.id][id];
    return pub && PHOTO_PATH.test(pub.photo) ? pub : null;
  }
  /** 写真をえらぶ：iPad の Safari は、画面に置いていない「ファイルをえらぶ」だと、えらんだ写真を知らせてこないことがあるので、画面に置いてから開く */
  function pickPhoto(onPicked) {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "image/*";
    inp.style.cssText = "position:fixed;left:-1000px;top:0;width:1px;height:1px;opacity:0";
    document.body.appendChild(inp);
    let done = false;
    const fire = async () => {
      if (done || !inp.files || !inp.files[0]) return;
      done = true;
      try { await onPicked(await shrinkPhoto(inp.files[0])); }
      catch (e) { alert("写真を入れられませんでした：" + e.message); }
      finally { inp.remove(); }
    };
    inp.addEventListener("change", fire);
    inp.addEventListener("input", fire);
    inp.click();
  }
  /** 写真を小さくする（長い辺 900px の JPEG。撮影場所などの記録は入らない） */
  function shrinkPhoto(file) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 900 / Math.max(img.width, img.height)), cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url); res(cv.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("写真を読めませんでした")); };
      img.src = url;
    });
  }
  const findNote = (id) => S.notes.find((n) => n.id === id) || pubNotes().find((n) => n.id === id);
  function buildNotes() {
    disposeGroup(groups.notes);
    for (const nt of pubNotes().concat(S.notes)) {
      const y = groundAt(nt.x, nt.z) * S.ve;
      const top = y + 60;
      const grp = new THREE.Group();
      grp.add(pinLine(nt.x, nt.z, y, top, 0x8a6d00));
      const mark = isMarkKind(nt.kind), home = nt.kind === "home";
      const txt = mark ? (home ? "🏠 " : "📍 ") + wrapText(nt.text, 14) + (nt.photo ? " 📷" : "") : (nt.photo ? "📷 " : "") + wrapText(nt.text, 14) + (nt.author && !nt.pub ? "\n― " + nt.author : "");
      const lab = makeLabel(txt, home ? { bg: "#e6f0ff", color: "#1f4f99", border: "#1f4f99", size: 14 } : mark ? { bg: "#ffffff", color: "#b3261e", border: "#b3261e", size: 14 } : { bg: nt.color || "#ffd54f", border: nt.pub ? "#1f7a8c" : "rgba(0,0,0,0.3)", size: 13 });
      lab.position.set(nt.x, top, nt.z);
      lab.userData.pick = { type: "note", id: nt.id };
      lab.userData.dc = mark ? 1 : 2.5; // 先生・子どもがつけた目印は だいじ
      lab.userData.isLabel = true;
      grp.add(lab);
      groups.notes.add(grp);
    }
    applyVisibility();
  }
  function wrapText(t, w) {
    const out = [];
    for (const para of String(t).split("\n")) {
      let s = para;
      while (s.length > w) { out.push(s.slice(0, w)); s = s.slice(w); }
      out.push(s);
    }
    return out.slice(0, 6).join("\n");
  }

  function applyVisibility() {
    if (!groups.bores) return;
    groups.bores.visible = S.showBores;
    groups.labels.visible = S.labels;
    groups.notes.visible = S.showNotes;
    groups.ring.visible = S.ring;
    groups.bores.children.forEach((c) => { if (c.userData.isLabel) c.visible = !!S.boreSel || (S.labels && S.boreNames !== "none"); else if (c.userData.isPin) c.visible = !!S.boreSel || S.boreNames !== "none"; });
  }

  // ---------- 地図の画像 ----------
  /** 地図の画像を1つ読み込む（読み込めたら true） */
  async function ensureMapCanvas(type, quiet) {
    S.mapCanvas = S.mapCanvas || {};
    if (S.mapCanvas[type]) return true;
    const mt = C.MAP_TYPES[type];
    if (mt.local) { S.mapCanvas[type] = localReliefCanvas(); return true; }
    let done = 0;
    const hideLater = quiet || $("loading").classList.contains("hidden");
    if (!hideLater) setLoading("地図を読み込み中…");
    // 広い範囲では、画像が大きくなりすぎないようにズームを下げる
    let zoom = mt.zoom;
    const mpp = (zz) => (156543.03392804097 * Math.cos((S.site.center.lat * Math.PI) / 180)) / Math.pow(2, zz);
    while (zoom > 12 && (2 * S.site.half) / mpp(zoom) > 4096) zoom--;
    const r = await GEO.loadMapCanvas(S.frame, S.site.half, zoom, mt.url, () => {
      done++;
      if (!hideLater) setLoading("地図を読み込み中…（" + done + "枚）");
    }, !!mt.under);
    if (!r.ok) return false;
    S.mapCanvas[type] = r.canvas;
    return true;
  }
  async function setMap(type) {
    const prev = S.mapType && S.mapCanvas && S.mapCanvas[S.mapType] ? S.mapType : null;
    const mt = C.MAP_TYPES[type];
    if (mt.geology && !prev) flashHint("地質図を読み込み中…");
    let ok = await ensureMapCanvas(type);
    if (ok && mt.under) ok = await ensureMapCanvas(mt.under);
    if (!ok) {
      if (prev && prev !== type) {
        flashHint("「" + mt.name + "」はこの場所では読み込めませんでした。前の地図にもどします。");
        $("mapSelect").value = prev;
        return;
      }
      flashHint("地図の画像を読み込めませんでした。「高さで色分け」に切りかえます。");
      return setMap("local");
    }
    if (S.mapType !== type) S.cardClosed.cmpCard = S.cardClosed.geoCard = false; // えらび直したら、説明をまた出す
    S.mapType = type;
    store.set("chisou3d:map2", type);
    $("mapSelect").value = type;
    applyTexture();
    updateMapCards();
  }
  // ---------- 地図の横に出す小さな説明（✕でとじられる） ----------
  function fcard(id, title) {
    let el = $(id);
    if (!el) {
      el = document.createElement("div");
      el.id = id; el.className = "fcard";
      el.innerHTML = '<div class="fc-head"><b></b><button type="button" class="fc-x" aria-label="とじる" title="とじる">✕</button></div><div class="fc-body"></div>';
      el.querySelector(".fc-x").onclick = () => { S.cardClosed[id] = true; el.classList.add("hidden"); };
      $("floatStack").appendChild(el);
    }
    el.querySelector(".fc-head b").textContent = title;
    return el;
  }
  function showCard(id, on) {
    const el = $(id); if (!el) return;
    el.classList.toggle("hidden", !on || !!S.cardClosed[id]);
  }
  /** 地図の種類に合わせて、「昔と今をくらべる」・「地質図の説明」を出す */
  function updateMapCards() {
    const mt = C.MAP_TYPES[S.mapType] || {};
    const old = mt.group === "昔の写真";
    if (old) {
      const el = fcard("cmpCard", "🕰 昔と今をくらべる");
      if (!el.dataset.ready) {
        el.dataset.ready = 1;
        el.querySelector(".fc-body").innerHTML = '<div class="cmp-row"><span>昔</span><input type="range" id="cmpRange" min="0" max="100" value="0"><span>今</span></div><p class="hint" id="cmpNote"></p>';
        let raf = 0;
        $("cmpRange").oninput = async () => {
          if (!S.mapCanvas.photo) { $("cmpNote").textContent = "今の航空写真を読み込み中…"; if (!(await ensureMapCanvas("photo", true))) { $("cmpNote").textContent = "今の航空写真を読み込めませんでした"; return; } }
          S.compare = +$("cmpRange").value / 100;
          if (!raf) raf = requestAnimationFrame(() => { raf = 0; applyTexture(); });
          $("cmpNote").textContent = "";
        };
      }
      $("cmpNote").textContent = "つまみを右へ動かすと、今の航空写真が重なっていきます。家が建つ前の、谷や台地の形をさがそう。";
      $("cmpRange").value = Math.round((S.compare || 0) * 100);
    } else S.compare = 0;
    showCard("cmpCard", old);
    if (mt.geology) geologyCard(); else showCard("geoCard", false);
  }
  /** 地質図の説明：模型の範囲の何か所かで「ここは何の地層か」を産総研に聞いて、一覧にする */
  async function geologyCard() {
    const el = fcard("geoCard", "🪨 地質図（地面の下は何？）");
    showCard("geoCard", true);
    const body = el.querySelector(".fc-body");
    const src = '<p class="fc-src">出典：<a href="https://gbank.gsj.jp/seamless/" target="_blank" rel="noopener">産総研 地質調査総合センター「20万分の1日本シームレス地質図V2」↗</a>。' +
      "地質図は広い範囲をまとめてかいた図なので、模型（ボーリングからの推定）と細かい所はちがうことがあります。</p>";
    if (S.geoLegend && S.geoLegend.site === S.site.id + S.site.half) { body.innerHTML = S.geoLegend.html + src; return; }
    body.innerHTML = '<p class="hint">この場所の地質を調べています…</p>' + src;
    const h = S.site.half, pts = [[0, 0]];
    for (const fx of [-0.6, 0, 0.6]) for (const fz of [-0.6, 0, 0.6]) if (fx || fz) pts.push([fx * h, fz * h]);
    const seen = new Map();
    await Promise.all(pts.map(async ([x, z], i) => {
      const ll = S.frame.toLatLon(x, z);
      try {
        const res = await fetch(C.GEOLOGY_LEGEND + "?point=" + ll.lat.toFixed(6) + "," + ll.lon.toFixed(6));
        if (!res.ok) return;
        const j = await res.json(), d = Array.isArray(j) ? j[0] : j;
        if (!d) return;
        const age = d.formationAge_ja || d.formationAge || "", rock = d.lithology_ja || d.lithology || "", grp = d.group_ja || d.group || "";
        const k = (d.symbol || "") + age + rock;
        if (!k.trim()) return;
        const color = d.r != null ? "rgb(" + d.r + "," + d.g + "," + d.b + ")" : d.color || "#ccc";
        if (!seen.has(k)) seen.set(k, { age, rock, grp, color, center: i === 0 });
        else if (i === 0) seen.get(k).center = true;
      } catch (e) { /* つながらないときは、下の説明だけ出す */ }
    }));
    let html;
    if (seen.size) {
      html = '<ul class="geo-list">' + Array.from(seen.values()).sort((a, b) => b.center - a.center).map((v) =>
        '<li><i style="background:' + v.color + '"></i><span>' + (v.center ? "<b>🏫 学校のあたり：</b>" : "") + esc(v.age) + (v.rock ? "の <b>" + esc(v.rock) + "</b>" : "") + (v.grp ? "<small>（" + esc(v.grp) + "）</small>" : "") + "</span></li>").join("") + "</ul>";
    } else html = '<p class="hint">色ごとの説明を読み込めませんでした。出典のサイトで、地図をタップすると調べられます。</p>';
    html += '<p class="hint">「〇〇紀・〇〇世」は、その地層ができた時代です。模型の「泥岩」「ローム層」などと見くらべてみよう。</p>';
    S.geoLegend = { site: S.site.id + S.site.half, html };
    body.innerHTML = html + src;
  }

  // ---------- 凹凸の見せ方 ----------
  const RELIEF = {
    none: "地図のまま",
    color: "高さで色分けを重ねる",
    contour: "等高線を重ねる",
    terrace: "段々模型（等高線模型）",
    shade: "影を強くする",
  };
  function reliefStep() {
    const range = S.stats.p98 - S.stats.p02;
    for (const st of [1, 2, 5, 10, 20, 50]) if (range / st <= 14) return st;
    return 100;
  }
  function terraceOf(h) { const st = reliefStep(); return Math.floor(h / st) * st; }
  function colorRamp(t) {
    const stops = [[0, [49, 110, 170]], [0.2, [90, 175, 190]], [0.4, [140, 200, 120]], [0.6, [230, 220, 110]], [0.8, [220, 150, 80]], [1, [170, 90, 60]]];
    t = Math.min(1, Math.max(0, t));
    for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1], [t1, c1] = stops[i], f = (t - t0) / (t1 - t0);
      return c0.map((v, k) => Math.round(v + (c1[k] - v) * f));
    }
    return stops[stops.length - 1][1];
  }
  function bandRange() {
    const st = reliefStep();
    return { st, lo: Math.floor(S.stats.min / st) * st, hi: Math.ceil(S.stats.max / st) * st };
  }
  /** 高さの色・等高線を描いた透明な画像 */
  function reliefOverlay(mode) {
    S.overlays = S.overlays || {};
    if (S.overlays[mode]) return S.overlays[mode];
    const size = 1024, half = S.site.half, d = (2 * half) / size;
    const cv = document.createElement("canvas");
    cv.width = cv.height = size;
    const ctx = cv.getContext("2d"), img = ctx.createImageData(size, size);
    const { st, lo, hi } = bandRange();
    const H = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) H[y * size + x] = groundAt(-half + (x + 0.5) * d, -half + (y + 0.5) * d);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const k = y * size + x, h = H[k], band = Math.floor(h / st);
      let r = 0, g = 0, b = 0, a = 0;
      if (mode === "color" || mode === "terrace") {
        const t = mode === "terrace" ? (band * st + st / 2 - lo) / (hi - lo) : (h - lo) / (hi - lo);
        [r, g, b] = colorRamp(t);
        a = mode === "terrace" ? 170 : 125;
      }
      // 等高線：となりと段がちがう所
      const right = x < size - 1 ? Math.floor(H[k + 1] / st) : band, down = y < size - 1 ? Math.floor(H[k + size] / st) : band;
      if (band !== right || band !== down) {
        const major = Math.max(band, right, down) % 2 === 0;
        if (mode === "contour" || mode === "terrace") { r = 70; g = 40; b = 20; a = major ? 235 : 150; }
      }
      img.data[k * 4] = r; img.data[k * 4 + 1] = g; img.data[k * 4 + 2] = b; img.data[k * 4 + 3] = a;
    }
    ctx.putImageData(img, 0, 0);
    if (mode === "contour") {
      // 太い線をもう少し太く
      ctx.globalCompositeOperation = "source-over";
    }
    S.overlays[mode] = cv;
    return cv;
  }
  /** 防災の情報（ハザードマップ）を読み込む。いくつでも同時に重ねられる（S.hazards＝重ねている種類の一覧） */
  const HZ_ORDER = ["swale", "flood", "dosha", "lore"]; // 下から順にかく（土砂災害がいちばん上）
  function hazardOn(k) { return (S.hazards || []).includes(k); }
  async function setHazards(list) {
    S.hazards = HZ_ORDER.filter((k) => list.includes(k)).concat(list.filter((k) => C.HAZARDS[k] && !HZ_ORDER.includes(k)));
    document.querySelectorAll("#hazardChecks input[data-hz]").forEach((c) => (c.checked = hazardOn(c.dataset.hz)));
    S.hazardCanvas = S.hazardCanvas || {};
    if (hazardOn("lore")) await loadLore();
    buildLore();
    for (const type of S.hazards) {
      const hz = C.HAZARDS[type];
      if (hz.lore || S.hazardCanvas[type]) continue;
      flashHint("防災の情報を読み込み中…");
      let zoom = hz.zoom;
      const mpp = (zz) => (156543.03392804097 * Math.cos((S.site.center.lat * Math.PI) / 180)) / Math.pow(2, zz);
      while (zoom > 12 && (2 * S.site.half) / mpp(zoom) > 4096) zoom--;
      let merged = null, ok = 0;
      for (const url of hz.urls) {
        const r = await GEO.loadMapCanvas(S.frame, S.site.half, zoom, url, null, true);
        ok += r.ok;
        if (!merged) merged = r.canvas; else merged.getContext("2d").drawImage(r.canvas, 0, 0);
      }
      // 範囲に情報がない（警戒区域がない）ことも、つながらないこともある
      if (!ok) flashHint("この範囲には「" + hz.name + "」の情報がないか、読み込めませんでした");
      S.hazardCanvas[type] = merged;
    }
    applyTexture();
    const box = $("hazardNote");
    if (!S.hazards.length) box.classList.add("hidden");
    else {
      box.innerHTML = S.hazards.map((k) => "<b>" + esc(C.HAZARDS[k].name) + "</b><br>" + esc(C.HAZARDS[k].legend) + (k === "lore" ? "<br>" + loreSummary() : "")).join("<br><br>") +
        (S.hazards.length > 1 ? "<br><br>重なっている所は、いくつもの危険がある所です。" : "") +
        '<br>谷の底（沖積層）や急な坂と、くらべてみよう。<br><a href="https://disaportal.gsi.go.jp/" target="_blank" rel="noopener">ハザードマップポータルサイト ↗</a>';
      box.classList.remove("hidden");
    }
  }
  function toggleHazard(k, on) { setHazards(on ? (S.hazards || []).concat(k) : (S.hazards || []).filter((x) => x !== k)); }
  function applyTexture() {
    if (!S.mapCanvas || !S.mapCanvas[S.mapType]) return;
    const mt = C.MAP_TYPES[S.mapType] || {};
    let base = S.mapCanvas[S.mapType];
    let canvas = base;
    const hzs = (S.hazards || []).map((k) => S.hazardCanvas && S.hazardCanvas[k]).filter(Boolean), hz = hzs.length > 0;
    const lines = S.showRivers && S.rivers || S.showYato && yatoList().length || S.showRails && S.rails && S.rails.length;
    const under = mt.under && S.mapCanvas[mt.under];
    const cmp = S.compare > 0 && mt.group === "昔の写真" && S.mapCanvas.photo;
    if (["color", "contour", "terrace"].includes(S.relief) || hz || lines || under || cmp || S.showBasin) {
      if (under) base = under; // 地質図を、航空写真の上にすかして重ねる
      // 同じ大きさなら、前のキャンバスを使い回す（つまみを動かしたとき軽くするため）
      canvas = S.texCanvas && S.texCanvas.width === base.width && S.texCanvas.height === base.height ? S.texCanvas : document.createElement("canvas");
      canvas.width = base.width; canvas.height = base.height;
      S.texCanvas = canvas;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(base, 0, 0);
      ctx.imageSmoothingEnabled = true;
      if (under) { ctx.globalAlpha = mt.alpha || 0.55; ctx.drawImage(S.mapCanvas[S.mapType], 0, 0, canvas.width, canvas.height); ctx.globalAlpha = 1; }
      if (cmp) { ctx.globalAlpha = S.compare; ctx.drawImage(S.mapCanvas.photo, 0, 0, canvas.width, canvas.height); ctx.globalAlpha = 1; }
      if (S.showBasin) drawBasinOnMap(ctx, canvas.width, canvas.height);
      if (["color", "contour", "terrace"].includes(S.relief)) ctx.drawImage(reliefOverlay(S.relief), 0, 0, canvas.width, canvas.height);
      if (hz) { ctx.globalAlpha = hzs.length > 1 ? 0.7 : 0.75; for (const c of hzs) ctx.drawImage(c, 0, 0, canvas.width, canvas.height); ctx.globalAlpha = 1; }
      if (lines) drawLinesOnMap(ctx, canvas.width, canvas.height);
    }
    if (S.curTex && S.curTex.image === canvas) { S.curTex.needsUpdate = true; return; }
    if (S.curTex) S.curTex.dispose();
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    S.curTex = tex;
    texMat.map = tex;
    texMat.needsUpdate = true;
  }
  // ---------- 模型を切る：赤いガイド線 ----------
  //  向き ang（0＝東西の線、90°＝南北の線）と、まん中からのずれ off（m）で、切る線を決める
  S.cutGuide = { ang: 0, off: 0 };
  function cutGuideEnds() {
    const g = S.cutGuide, h = S.site.half, ux = Math.cos(g.ang), uz = Math.sin(g.ang), nx = -uz, nz = ux;
    const cx = nx * g.off, cz = nz * g.off;
    let t0 = -Infinity, t1 = Infinity;
    for (const [p, u] of [[cx, ux], [cz, uz]]) {
      if (Math.abs(u) < 1e-9) { if (Math.abs(p) > h) return null; continue; }
      const ta = (-h - p) / u, tb = (h - p) / u;
      t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (!(t1 - t0 > 20)) return null;
    t0 += 1; t1 -= 1;
    return [{ x: cx + ux * t0, z: cz + uz * t0 }, { x: cx + ux * t1, z: cz + uz * t1 }];
  }
  function cutDirName(a) {
    const d = ((((a * 180) / Math.PI) % 180) + 180) % 180;
    return d < 22.5 || d >= 157.5 ? "東西" : d < 67.5 ? "北西〜南東" : d < 112.5 ? "南北" : "北東〜南西";
  }
  function syncCutGuideUI() {
    const g = S.cutGuide, h = S.site.half;
    g.off = Math.max(-h * 0.98, Math.min(h * 0.98, g.off));
    $("cutAng").value = Math.round(((((g.ang * 180) / Math.PI) % 180) + 180) % 180);
    $("cutOff").value = Math.round((g.off / h) * 100);
    $("cutAngV").textContent = cutDirName(g.ang);
  }
  function buildCutGuide() {
    if (!groups.guide) return;
    disposeGroup(groups.guide);
    if (S.mode !== "cut" || S.section) return;
    const e = cutGuideEnds(); if (!e) return;
    const [a, b] = e, len = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(2, Math.round(len / (S.grid.step * 0.7)));
    const pts = [];
    for (let i = 0; i <= n; i++) { const x = a.x + ((b.x - a.x) * i) / n, z = a.z + ((b.z - a.z) * i) / n; pts.push({ x, z, y: surfaceAt(x, z) * S.ve }); }
    // 模型の外まで線をのばす（奥のほうでも、どこに線があるかわかるように）
    const ext = S.site.half * 0.3, ux = (b.x - a.x) / len, uz = (b.z - a.z) / len, p0 = pts[0], p1 = pts[pts.length - 1];
    const line = [{ x: p0.x - ux * ext, z: p0.z - uz * ext, y: p0.y }].concat(pts, [{ x: p1.x + ux * ext, z: p1.z + uz * ext, y: p1.y }]);
    // 地面の上の赤い帯
    const pos = [];
    stripInto(pos, line, Math.max(6, S.site.half * 0.011), 2);
    const gg = new THREE.BufferGeometry(); gg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const band = new THREE.Mesh(gg, new THREE.MeshBasicMaterial({ color: 0xe53935, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 }));
    band.renderOrder = 5; groups.guide.add(band);
    // ナイフの面（うすい赤）：ここで模型が切られる
    const top = Math.max(...pts.map((p) => p.y)) + 30, bot = S.model.base * S.ve, wall = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1];
      wall.push(p.x, bot, p.z, q.x, bot, q.z, q.x, top, q.z, p.x, bot, p.z, q.x, top, q.z, p.x, top, p.z);
    }
    const wg = new THREE.BufferGeometry(); wg.setAttribute("position", new THREE.Float32BufferAttribute(wall, 3));
    groups.guide.add(new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ color: 0xe53935, side: THREE.DoubleSide, transparent: true, opacity: 0.22, depthWrite: false })));
    // 両はしの目じるし（高い赤いぼう＋🔪）：遠くからでも線の向きがわかる
    const poleH = S.site.half * 0.12, pr = Math.max(3, S.site.half * 0.006);
    for (const p of [line[0], line[line.length - 1]]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(pr, pr, poleH, 8), new THREE.MeshBasicMaterial({ color: 0xe53935 }));
      pole.position.set(p.x, p.y + poleH / 2, p.z); groups.guide.add(pole);
      const lab = makeLabel("🔪", { bg: "#e53935", color: "#fff", bold: true, size: 14 });
      lab.position.set(p.x, p.y + poleH + 4, p.z); groups.guide.add(lab);
    }
  }

  // ---------- 自然災害伝承碑（国土地理院） ----------
  async function loadLore() {
    if (S.lore && S.lore.site === S.site.id + S.site.half) return;
    flashHint("自然災害伝承碑を読み込み中…");
    const z = 7, c = S.site.center, n = Math.pow(2, z);
    const tx = (lon) => Math.floor(((lon + 180) / 360) * n), ty = (lat) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
    const d = 0.2, tiles = new Set();
    for (const la of [c.lat - d, c.lat + d]) for (const lo of [c.lon - d, c.lon + d]) tiles.add(tx(lo) + "/" + ty(la));
    const all = [];
    for (const t of tiles) {
      try {
        const res = await fetch(C.LORE_URL.replace("{z}", z).replace("{x}/{y}", t));
        if (!res.ok) continue;
        const j = await res.json();
        for (const f of j.features || []) {
          const [lon, lat] = f.geometry.coordinates, p = S.frame.toLocal(lat, lon), pr = f.properties || {};
          all.push({ id: pr.ID || lat + "," + lon, x: p.x, z: p.z, dist: Math.hypot(p.x, p.z), name: pr.LoreName || "伝承碑", kind: pr.DisasterKind || "", dname: String(pr.DisasterName || "").replace(/<br>/g, " "), info: pr.DisasterInfo || "", addr: pr.Address || "", img: pr.Image || "" });
        }
      } catch (e) { /* つながらない */ }
    }
    const seen = new Set();
    S.lore = { site: S.site.id + S.site.half, list: all.filter((a) => (seen.has(a.id) ? false : seen.add(a.id))).sort((a, b) => a.dist - b.dist) };
  }
  function loreInside() { const h = S.site.half; return S.lore ? S.lore.list.filter((a) => Math.abs(a.x) < h && Math.abs(a.z) < h) : []; }
  function loreSummary() {
    if (!S.lore || !S.lore.list.length) return "（読み込めなかったか、近くに石碑がありません）";
    const inside = loreInside();
    if (inside.length) return "模型の中に <b>" + inside.length + "か所</b>あります。旗をタップすると説明が出ます。";
    const nb = S.lore.list.slice(0, 3).map((a) => esc(a.name) + "（" + esc(a.kind) + "・約" + (a.dist / 1000).toFixed(1) + "km先）").join("、");
    return "模型の範囲にはありません。いちばん近いのは：" + nb;
  }
  function buildLore() {
    if (!groups.lore) return;
    disposeGroup(groups.lore);
    if (!hazardOn("lore")) return;
    for (const a of loreInside()) {
      const y = groundAt(a.x, a.z) * S.ve, top = y + 55, grp = new THREE.Group();
      grp.add(pinLine(a.x, a.z, y, top, 0x6a1b9a));
      const lab = makeLabel("🪦 " + a.name + (a.kind ? "（" + a.kind + "）" : ""), { bg: "#f3e5f5", border: "#6a1b9a", size: 13 });
      lab.position.set(a.x, top, a.z); lab.userData.pick = { type: "lore", id: a.id };
      grp.add(lab); groups.lore.add(grp);
    }
  }
  function showLore(id) {
    const a = S.lore && S.lore.list.find((x) => x.id === id);
    if (!a) return;
    openDetail("<h3>🪦 " + esc(a.name) + "</h3>" +
      '<div class="meta">' + esc(a.dname) + (a.kind ? "（" + esc(a.kind) + "）" : "") + "<br>" + esc(a.addr) + "</div>" +
      "<p>" + esc(a.info) + "</p>" +
      (/^https:\/\//.test(a.img) ? '<a href="' + esc(a.img) + '" target="_blank" rel="noopener"><img class="log-image" src="' + esc(a.img) + '" alt="石碑の写真"></a>' : "") +
      '<p class="meta">出典：国土地理院「自然災害伝承碑」</p>');
  }

  // ---------- どこでもボーリング（タップした所の地下を、模型から推定） ----------
  function setDig(on) {
    S.digOn = on;
    $("btnDig").classList.toggle("on", on);
    if (on) {
      if (S.mode !== "view") setMode("view");
      const el = fcard("digCard", "⛏ どこでもボーリング");
      el.querySelector(".fc-body").innerHTML = '<p><b>模型をタップ</b>すると、その場所の地下の<b>推定の柱状図</b>が出ます。自分の家や公園の下を調べてみよう。</p><p class="hint">終わるときは ✕ を押します。</p>';
      el.querySelector(".fc-x").onclick = () => setDig(false);
      S.cardClosed.digCard = false; showCard("digCard", true);
      setHint("⛏ 模型の好きな所をタップしてください");
    } else { showCard("digCard", false); S.dig = null; buildDig(); setHint(modeHint()); }
  }
  function buildDig() {
    if (!groups.dig) return;
    disposeGroup(groups.dig);
    if (!S.dig) return;
    const y = groundAt(S.dig.x, S.dig.z) * S.ve;
    groups.dig.add(pinLine(S.dig.x, S.dig.z, y, y + 70, 0xc62828));
    const lab = makeLabel("⛏ ここ", { bg: "#ffebee", border: "#c62828", size: 14, bold: true });
    lab.position.set(S.dig.x, y + 70, S.dig.z); groups.dig.add(lab);
  }
  function digAt(p) {
    S.dig = p; buildDig();
    const s = GL.sampleModel(S.model, p.x, p.z), layers = S.site.layers, g = groundAt(p.x, p.z);
    const segs = [];
    layers.forEach((l, li) => { const top = Math.min(s.tops[li], g), bot = s.bots[li]; if (top - bot > 0.05) segs.push({ l, top, bot }); });
    segs.sort((a, b) => b.top - a.top);
    const bottom = Math.max(S.model.base, g - 60), depth = Math.max(1, g - bottom);
    const W = 320, colX = 70, colW = 56, pxm = Math.min(14, Math.max(4, 380 / depth)), y0 = 22;
    let svg = '<svg viewBox="0 0 ' + W + " " + (depth * pxm + 40) + '" width="100%" style="max-width:' + W + 'px">' +
      '<text x="4" y="12" font-size="11" fill="#5a6873">深さ(m)</text><text x="' + (colX + colW + 8) + '" y="12" font-size="11" fill="#5a6873">地層（推定）</text>';
    let lastY = -99;
    for (const sg of segs) {
      const a = Math.max(0, g - sg.top), b = Math.min(depth, g - sg.bot);
      if (b <= a) continue;
      const y1 = y0 + a * pxm, y2 = y0 + b * pxm, ly = Math.max((y1 + y2) / 2 + 4, lastY + 13); lastY = ly;
      svg += '<rect x="' + colX + '" y="' + y1 + '" width="' + colW + '" height="' + Math.max(1, y2 - y1) + '" fill="' + sg.l.color + '" stroke="#333" stroke-width="0.8" stroke-dasharray="4 2"/>' +
        '<text x="' + (colX - 6) + '" y="' + (y2 + 4) + '" font-size="11" text-anchor="end" fill="#333">' + b.toFixed(0) + "</text>" +
        '<text x="' + (colX + colW + 8) + '" y="' + ly + '" font-size="12" fill="#1f2a33">' + esc(sg.l.short || sg.l.name) + "</text>";
    }
    svg += "</svg>";
    let near = null;
    for (const b of S.bores) { const dd = Math.hypot(b.x - p.x, b.z - p.z); if (!near || dd < near.d) near = { b, d: dd }; }
    const trust = !near ? "資料なし" : near.d < 100 ? "わりと近くに本物の資料があります" : near.d < 300 ? "少しはなれた資料から推定しています" : "資料が遠いので、あまり確かではありません";
    openDetail("<h3>⛏ ここの地下は？（推定）</h3>" +
      '<div class="warnbox">⚠ これは本物のボーリングではありません。まわりのボーリング資料から<b>推定した</b>柱状図です（点線のわく）。</div>' +
      '<div class="meta">地面の標高：<b>' + g.toFixed(1) + "m</b><br>" +
      (near ? "いちばん近い本物の資料：" + esc(near.b.name) + "（約" + Math.round(near.d) + "m）<br>" : "") + "たしからしさ：" + trust + "</div>" + svg +
      (near ? '<div class="actions"><button id="digNear">🔍 近くの本物の柱状図を見る</button></div>' : ""));
    if (near) $("digNear").onclick = () => showBore(near.b.id);
  }

  // ---------- 3Dプリンター用のデータ（Bambu Lab A1 mini／A2L 向け：3MF／STL） ----------
  //  いま画面に出している模型（半径・はがした地層・高さの強調）を、そのまま印刷用の形にする。
  //  A1 mini の造形サイズは 180×180×180mm。3MF は Bambu Studio でそのまま開けて、
  //  「地層ごとに色分け」にすると、地層が別々の部品になる（AMS lite で色を割り当てられる）。
  // 造形サイズ（mm）：模型は正方形なので、一辺は短い方（A2L は 320mm）で決める
  const PRINTERS = {
    a1mini: { name: "A1 mini", w: 180, d: 180, h: 180, def: 170, sizes: [[170, "170mm（いっぱい）"], [150, "150mm"], [120, "120mm"], [100, "100mm（早く印刷できる）"]] },
    a2l: { name: "A2L", w: 330, d: 320, h: 325, def: 250, sizes: [[300, "300mm（いっぱい・とても時間がかかる）"], [250, "250mm"], [200, "200mm"], [170, "170mm"], [120, "120mm（早く印刷できる）"]] },
  };
  const printer = () => PRINTERS[$("prPrinter").value] || PRINTERS.a1mini;
  function fillPrintSizes(useDefault) {
    const pr = printer(), old = useDefault ? pr.def : +$("prSize").value;
    $("prSize").innerHTML = pr.sizes.map(([v, t]) => '<option value="' + v + '">' + t + "</option>").join("");
    if (pr.sizes.some(([v]) => v === old)) $("prSize").value = old;
  }
  function openPrintDialog() {
    const d = $("printDialog");
    $("prPrinter").value = store.get("chisou3d:printer", "a1mini");
    fillPrintSizes(!$("prSize").value);
    $("prVe").innerHTML = [["now", "今の表示と同じ（×" + S.ve + "）"], ["1", "×1（本当の形）"], ["2", "×2"], ["3", "×3"], ["5", "×5"]].map(([v, t]) => '<option value="' + v + '">' + t + "</option>").join("");
    const upd = () => {
      const o = printOpts(), h = o.heightMM;
      $("prInfo").innerHTML = "できあがり：<b>" + o.sizeMM + "mm × " + o.sizeMM + "mm、高さ 約" + h.toFixed(0) + "mm</b>（" + (o.color ? "地層ごとに色分け・" + o.bandsCount + "色" : "1色") + "）<br>" +
        (h > printer().h - 5 ? '<span class="warn">⚠ 高すぎて ' + printer().name + "（高さ" + printer().h + "mm）に入りません。高さの強調を小さくしてください</span>" : "✅ Bambu Lab " + printer().name + "（" + printer().w + "×" + printer().d + "×" + printer().h + "mm）に入ります") +
        (S.peel ? "<br>はがした地層は、はがしたままの形で作ります" : "") + (S.section ? "<br>※ 切った模型は、切る前の四角い形で作ります" : "");
      $("prInfo").innerHTML += "<br>裏の穴：" + (o.holeD ? "<b>" + o.holeBores.length + "か所・直径" + o.holeD + "mm</b>（底から、地面の" + HOLE_SKIN + "mm下まで。穴が入るように土台は" + o.baseMM + "mm）" : "あけない");
      const pl = o.bores.length ? o.bores : o.holeBores;
      if (pl.length) $("prInfo").innerHTML += '<details class="hint"><summary>地点の番号と柱状図（' + pl.length + "か所）</summary><ol>" + pl.map((b) => "<li>" + esc(withNick(b)) + "</li>").join("") + "</ol>Bambu Studio の部品の一覧にも「地点1：…」の名前で出ます。</details>";
      $("prInfo").innerHTML += "<br>柱状図の地点の印：" + (o.bores.length ? "<b>" + o.bores.length + "か所</b>（いま画面に出している柱。☰パネルの「📍 表示する柱をえらぶ」で しぼれます）。印は別の部品（赤）になるので、Bambu Studio で色をつけられます" : "付けない");
      $("prFmt").querySelector('[value="stl"]').disabled = o.color;
      if (o.color && $("prFmt").value === "stl") $("prFmt").value = "3mf";
    };
    ["prSize", "prVe", "prBase", "prColor", "prFmt", "prBores", "prHole"].forEach((id) => ($(id).onchange = upd));
    $("prPrinter").onchange = () => { store.set("chisou3d:printer", $("prPrinter").value); fillPrintSizes(true); upd(); };
    upd();
    $("prGo").onclick = async () => { $("prGo").disabled = true; $("prGo").textContent = "つくっています…"; try { await exportPrint(printOpts()); d.close(); } finally { $("prGo").disabled = false; $("prGo").textContent = "💾 保存する"; } };
    d.showModal();
  }
  /** 印刷の設定と、高さ（mm）の見積もり */
  function printOpts() {
    const sizeMM = +$("prSize").value, ve = $("prVe").value === "now" ? S.ve : +$("prVe").value, color = $("prColor").value === "layers";
    // 箸の穴をあけるときは、谷の所でも穴が入るように、土台を 8mm 以上にする
    const baseMM = Math.max(+$("prBase").value, +$("prHole").value ? 8 : 0);
    const g = S.grid, k = sizeMM / (2 * g.half), top = surfaceHeights();
    let hi = -Infinity, lo = Infinity; for (let i = 0; i < top.length; i++) { hi = Math.max(hi, top[i]); lo = Math.min(lo, top[i]); }
    const bottom = color ? S.model.base : lo;
    const bands = color ? printBands(top).length : 1;
    // 柱状図の地点（いま画面に出している柱＝子どもに見せている柱）に、小さな印を付ける
    const bores = +$("prBores").value ? printBores() : [];
    // 裏から箸をさす穴（直径 mm。0 は あけない）
    const holeD = +$("prHole").value, holeBores = holeD ? printBores() : [];
    return { sizeMM, ve, baseMM, color, fmt: $("prFmt").value, k, top, bottom, heightMM: baseMM + (hi - bottom) * k * ve + (bores.length ? MARK_H : 0), bandsCount: bands, bores, holeD, holeBores };
  }
  /** 3Dプリンターに入れる柱：いま画面に出している柱（「？」にした柱・範囲の外は入れない） */
  function printBores() {
    const l = S.bores.filter((b) => !isNaN(b.elev) && b.segs.length && !S.hiddenBores.has(b.id) && Math.abs(b.x) <= S.grid.half && Math.abs(b.z) <= S.grid.half);
    return S.showOnly ? l.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)) : l; // えらんだ柱だけのときは、一覧の番号と同じ順
  }
  /** 印刷する地面の高さ（その柱の場所の、いちばん近い格子点） */
  function printGroundAt(top, b) {
    const g = S.grid, N = g.n + 1;
    const i = Math.max(0, Math.min(N - 1, Math.round((b.x + g.half) / g.step))), j = Math.max(0, Math.min(N - 1, Math.round((b.z + g.half) / g.step)));
    return top[j * N + i];
  }
  /** 八角柱（とじた形）：中心(cx,cy)、高さ z0〜z1、半径 r（mm） */
  function prismMesh(cx, cy, z0, z1, r, out) {
    const n = 8, V = out.V, T = out.T, base = V.length;
    for (let q = 0; q < n; q++) { const a = (q / n) * Math.PI * 2 + Math.PI / 8; V.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z0]); }
    for (let q = 0; q < n; q++) { const a = (q / n) * Math.PI * 2 + Math.PI / 8; V.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z1]); }
    V.push([cx, cy, z0], [cx, cy, z1]);
    const bc = base + 2 * n, tc = bc + 1;
    for (let q = 0; q < n; q++) {
      const b0 = base + q, b1 = base + ((q + 1) % n), t0 = b0 + n, t1 = b1 + n;
      T.push(b0, b1, t1, b0, t1, t0); // 横（外向き）
      T.push(tc, t0, t1); // 上
      T.push(bc, b1, b0); // 下
    }
  }
  /** 裏から箸をさす穴の計画：穴の中の格子点（q）と、穴の天井の高さ（m）。うすすぎて あけられない所は skipped */
  const HOLE_SKIN = 2; // 穴の上に残す厚さ（mm）。地面に穴が出ないように
  function holePlan(o, stride) {
    const out = { list: [], skipped: [] };
    if (!o.holeD || !o.holeBores.length) return out;
    const g = S.grid, N = g.n + 1, k = o.k, kv = k * o.ve;
    // 格子をあらく取るので、そのぶん穴を少し大きくして、箸が奥まで入るようにする
    const rM = (o.holeD / 2) / k + stride * g.step * 0.75;
    const baseM = (o.color ? S.model.base : o.bottom) - o.baseMM / kv;
    for (const b of o.holeBores) {
      const i0 = Math.round((b.x + g.half) / g.step), j0 = Math.round((b.z + g.half) / g.step), ri = Math.ceil(rM / g.step) + 1;
      const qs = []; let topMin = Infinity;
      for (let j = Math.max(0, j0 - ri); j <= Math.min(N - 1, j0 + ri); j++) for (let i = Math.max(0, i0 - ri); i <= Math.min(N - 1, i0 + ri); i++) {
        const x = -g.half + i * g.step, z = -g.half + j * g.step;
        if (Math.hypot(x - b.x, z - b.z) > rM) continue;
        const q = j * N + i; qs.push(q); topMin = Math.min(topMin, o.top[q]);
      }
      const ceil = topMin - HOLE_SKIN / kv;
      if (!qs.length || (ceil - baseM) * kv < 3) { out.skipped.push(b); continue; } // 3mm より浅い穴は あけない
      out.list.push({ b, qs, ceil, depthMM: (ceil - baseM) * kv });
    }
    return out;
  }
  /** 穴の所だけ、下の面を穴の天井まで上げる（上の面より上にはしない） */
  function holeBottom(top, bot, holes) {
    if (!holes.list.length) return bot;
    const nb = Float32Array.from(bot);
    for (const h of holes.list) for (const q of h.qs) nb[q] = Math.min(top[q], Math.max(nb[q], h.ceil));
    return nb;
  }
  /** 柱状図の地点の印：地面にのる低い丸（赤）。地下の柱状図は、この真下にある */
  const MARK_H = 1.2;
  function boreParts(o, zOf) {
    // 印は1か所ずつ別の部品にして、部品の名前を「地点①：柱状図の名前」にする（Bambu Studio の一覧で、どの印がどの柱状図か分かる）
    const g = S.grid, k = o.k, r = Math.max(1.5, Math.min(2.5, o.sizeMM / 100)), out = [];
    o.bores.forEach((b, n) => {
      const cx = (b.x + g.half) * k, cy = (g.half - b.z) * k, part = { name: "地点" + (n + 1) + "：" + withNick(b), color: "#d0342c", V: [], T: [] };
      // まわりの地面がでこぼこでも、印が地面からうかないように、いちばん低い所からうめる
      let zLow = Infinity, zHigh = -Infinity;
      for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const zz = zOf(printGroundAt(o.top, { x: b.x + (dx * r) / k, z: b.z + (dz * r) / k }));
        zLow = Math.min(zLow, zz); zHigh = Math.max(zHigh, zz);
      }
      prismMesh(cx, cy, zLow - 0.6, zHigh + MARK_H, r, part);
      out.push(part);
    });
    return out;
  }

  /** 地層ごとの「上の面・下の面」（いまの表面から土台まで、すきまなく重ねる） */
  function printBands(top) {
    const m = S.model, L = m.tops.length, M = top.length, out = [];
    let prev = Float32Array.from(top);
    for (let li = 0; li < L; li++) {
      const bot = new Float32Array(M);
      let maxT = 0;
      for (let q = 0; q < M; q++) {
        const b = li === L - 1 ? m.base : Math.max(m.base, Math.min(prev[q], m.bots[li][q]));
        bot[q] = b; maxT = Math.max(maxT, prev[q] - b);
      }
      if (maxT > 0.3) out.push({ li, top: prev, bot });
      prev = bot;
    }
    return out;
  }
  /** 上の面と下の面ではさまれた、とじた形（すきまのない立体）を作る */
  function bandMesh(topArr, botArr, N, stride, P) {
    const n = Math.floor((N - 1) / stride), W = n + 1, idx = (i, j) => (j * stride) * N + i * stride;
    const V = [], T = [];
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) V.push(P(i, j, topArr[idx(i, j)]));
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) V.push(P(i, j, botArr[idx(i, j)]));
    const t = (i, j) => j * W + i, b = (i, j) => W * W + j * W + i;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      T.push(t(i, j), t(i, j + 1), t(i + 1, j), t(i + 1, j), t(i, j + 1), t(i + 1, j + 1)); // 上（外向き）
      T.push(b(i, j), b(i + 1, j), b(i, j + 1), b(i + 1, j), b(i + 1, j + 1), b(i, j + 1)); // 下
    }
    // まわりのかべ（上から見て時計回りに一周）
    const ring = [];
    for (let i = 0; i < n; i++) ring.push([i, 0]);
    for (let j = 0; j < n; j++) ring.push([n, j]);
    for (let i = n; i > 0; i--) ring.push([i, n]);
    for (let j = n; j > 0; j--) ring.push([0, j]);
    for (let q = 0; q < ring.length; q++) {
      const [i0, j0] = ring[q], [i1, j1] = ring[(q + 1) % ring.length];
      T.push(t(i0, j0), t(i1, j1), b(i0, j0), t(i1, j1), b(i1, j1), b(i0, j0));
    }
    return { V, T };
  }
  async function exportPrint(o) {
    const g = S.grid, N = g.n + 1, k = o.k;
    // 色分けは部品が多くなるので、少しあらくする（1辺 約110点）
    // 大きく印刷するとき（A2L）は、そのぶん細かくする（色分け：約1.6mmごと／1色：約0.8mmごと）
    const pts = o.color ? Math.min(180, Math.round(o.sizeMM / 1.6)) : Math.min(360, Math.round(o.sizeMM / 0.8));
    const stride = Math.max(1, Math.round((N - 1) / pts));
    const zOf = (v) => Math.max(0, o.baseMM + (v - o.bottom) * k * o.ve);
    const P = (i, j, v) => [i * stride * g.step * k, (N - 1 - j * stride) * g.step * k, zOf(v)];
    const parts = [];
    // 裏から箸をさす穴：柱状図の地点の真下を、底から「地面の HOLE_SKIN mm 下」まで くりぬく
    const holes = holePlan(o, stride);
    if (o.color) {
      // いちばん下の地層を、土台の厚さの分だけ下にのばす
      const bands = printBands(o.top);
      const base = new Float32Array(o.top.length).fill(S.model.base - o.baseMM / (k * o.ve));
      bands[bands.length - 1] = Object.assign({}, bands[bands.length - 1], { bot: base });
      for (const bd of bands) { const L = S.site.layers[bd.li]; parts.push(Object.assign(bandMesh(bd.top, holeBottom(bd.top, bd.bot, holes), N, stride, P), { name: L.short || L.name, color: L.color })); }
    } else {
      const base = new Float32Array(o.top.length).fill(o.bottom - o.baseMM / (k * o.ve));
      parts.push(Object.assign(bandMesh(o.top, holeBottom(o.top, base, holes), N, stride, P), { name: S.site.title, color: "#c8b89a" }));
    }
    S.lastHoleInfo = holes;
    if (o.bores.length) {
      const bp = boreParts(o, zOf);
      if (o.fmt === "stl") for (const p of bp) { const off = parts[0].V.length; parts[0].V.push(...p.V); for (const t of p.T) parts[0].T.push(t + off); }
      else parts.push(...bp);
    }
    const name = "3D土地模型-" + S.site.title + "-" + printer().name.replace(/\s/g, "") + "-" + o.sizeMM + "mm-高さ×" + o.ve + (o.color ? "-地層色分け" : "") + (o.bores.length ? "-地点" + o.bores.length : "") + (o.holeD ? "-穴" + o.holeD + "mm" : "");
    if (o.fmt === "stl") {
      const p = parts[0], cnt = p.T.length / 3, buf = new ArrayBuffer(84 + cnt * 50), dv = new DataView(buf);
      for (let q = 0; q < cnt; q++) { let off = 84 + q * 50 + 12; for (let r = 0; r < 3; r++) { const v = p.V[p.T[q * 3 + r]]; for (let c = 0; c < 3; c++) { dv.setFloat32(off, v[c], true); off += 4; } } }
      dv.setUint32(80, cnt, true);
      download(name + ".stl", buf, "model/stl");
    } else {
      const blob = await make3MF(parts, S.site.title);
      download(name + ".3mf", blob, "model/3mf");
    }
    if (S.lastHoleInfo && S.lastHoleInfo.skipped.length) alert("模型がうすくて、穴をあけられなかった地点が " + S.lastHoleInfo.skipped.length + " か所あります（" + S.lastHoleInfo.skipped.map((b) => b.name).slice(0, 3).join("、") + (S.lastHoleInfo.skipped.length > 3 ? " など" : "") + "）。土台を厚くするか、高さの強調を大きくしてください。");
    flashHint("🧊 3Dプリンター用のデータを保存しました（" + o.sizeMM + "mm、高さ約" + o.heightMM.toFixed(0) + "mm）。Bambu Studio で開いてください");
  }
  /** 3MF（中身は zip）を作る。部品が複数あるときは「1つの模型の部品」としてまとめる */
  async function make3MF(parts, title) {
    const xmlEsc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const out = ['<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="ja-JP" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<metadata name="Title">' + xmlEsc(title) + '</metadata>\n<metadata name="Application">3D土地模型（chisou3d）</metadata>\n<resources>\n<basematerials id="1">'];
    for (const p of parts) out.push('<base name="' + xmlEsc(p.name) + '" displaycolor="' + p.color + '"/>');
    out.push("</basematerials>");
    parts.forEach((p, pi) => {
      const buf = ['<object id="' + (pi + 2) + '" type="model" name="' + xmlEsc(p.name) + '" pid="1" pindex="' + pi + '"><mesh><vertices>'];
      for (const v of p.V) buf.push('<vertex x="' + v[0].toFixed(3) + '" y="' + v[1].toFixed(3) + '" z="' + v[2].toFixed(3) + '"/>');
      buf.push("</vertices><triangles>");
      for (let q = 0; q < p.T.length; q += 3) buf.push('<triangle v1="' + p.T[q] + '" v2="' + p.T[q + 1] + '" v3="' + p.T[q + 2] + '"/>');
      buf.push("</triangles></mesh></object>");
      out.push(buf.join("\n"));
    });
    let buildId = 2;
    if (parts.length > 1) {
      buildId = parts.length + 2;
      out.push('<object id="' + buildId + '" type="model" name="' + xmlEsc(title) + '"><components>' + parts.map((p, pi) => '<component objectid="' + (pi + 2) + '"/>').join("") + "</components></object>");
    }
    out.push('</resources>\n<build><item objectid="' + buildId + '"/></build>\n</model>');
    const enc = new TextEncoder();
    return makeZip([
      ["[Content_Types].xml", enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')],
      ["_rels/.rels", enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')],
      ["3D/3dmodel.model", enc.encode(out.join("\n"))],
    ]);
  }
  /** かんたんな zip 作り（できる端末では圧縮する） */
  let crcTable = null;
  function crc32(u8) {
    if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
    let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  async function deflateRaw(u8) {
    if (typeof CompressionStream === "undefined") return null;
    try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()); } catch (e) { return null; }
  }
  async function makeZip(files) {
    const chunks = [], central = []; let offset = 0;
    const enc = new TextEncoder();
    for (const [name, data] of files) {
      const nm = enc.encode(name), crc = crc32(data), comp = await deflateRaw(data), method = comp ? 8 : 0, body = comp || data;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
      h.setUint32(14, crc, true); h.setUint32(18, body.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nm.length, true);
      chunks.push(new Uint8Array(h.buffer), nm, body);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true);
      c.setUint32(16, crc, true); c.setUint32(20, body.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), nm);
      offset += 30 + nm.length + body.length;
    }
    const csize = central.reduce((a, u) => a + u.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(e.buffer)], { type: "model/3mf" });
  }

  // ---------- 模型の切り口を印刷する ----------
  /** 切り口を正面から大きく写した画像（名札などは消す）。印刷用 */
  function captureCutImage() {
    const sec = S.section;
    if (!sec || !sec.straight) { renderer.render(scene, camera); return renderer.domElement.toDataURL("image/png"); }
    const sgn = S.sectionFlip ? -1 : 1;
    const nx = sec.uz * sgn, nz = -sec.ux * sgn;
    const smp = sec.samples, mid = smp[Math.floor(smp.length / 2)];
    let gMax = -Infinity; for (const q of smp) gMax = Math.max(gMax, q.g);
    const yTop = gMax * S.ve, yBot = S.model.base * S.ve, cy = (yTop + yBot) / 2;
    // 画像の形は、切り口の形に合わせる（上下に少しだけよゆう）
    const W = 2400, H = Math.round(Math.min(1300, Math.max(420, (W * ((yTop - yBot) * 1.3)) / (sec.length * 1.06))));
    const half = Math.tan(((camera.fov / 2) * Math.PI) / 180);
    const dist = Math.max((sec.length / 2) * 1.06 / (half * (W / H)), ((yTop - yBot) / 2) * 1.25 / half);
    // いまの見え方を覚えておく
    const keep = { pos: camera.position.clone(), q: camera.quaternion.clone(), aspect: camera.aspect, size: renderer.getSize(new THREE.Vector2()), pr: renderer.getPixelRatio() };
    const hidden = [];
    scene.traverse((o) => { if ((o.isSprite || o.userData.isLabel) && o.visible) { o.visible = false; hidden.push(o); } });
    camera.clearViewOffset();
    camera.aspect = W / H; camera.updateProjectionMatrix();
    camera.position.set(mid.x - nx * dist, cy, mid.z - nz * dist);
    camera.lookAt(mid.x, cy, mid.z);
    renderer.setPixelRatio(1); renderer.setSize(W, H, false);
    const bg = scene.background; scene.background = new THREE.Color(0xffffff);
    renderer.render(scene, camera);
    const img = renderer.domElement.toDataURL("image/png");
    // もとにもどす
    scene.background = bg;
    hidden.forEach((o) => (o.visible = true));
    renderer.setPixelRatio(keep.pr); renderer.setSize(keep.size.x, keep.size.y);
    camera.position.copy(keep.pos); camera.quaternion.copy(keep.q); camera.aspect = keep.aspect; camera.updateProjectionMatrix();
    updateViewOffset();
    controls.update();
    renderer.render(scene, camera);
    return img;
  }
  function printCut() {
    const w = window.open("", "_blank"); // iPadのSafari向けに、先に窓を開ける
    const img = captureCutImage();
    const blank = !!S.cutBlank;
    const legend = blank ? "" : '<div class="lg">' + S.visLayers.map((i) => { const l = S.site.layers[i]; return '<span><i style="background:' + l.color + '"></i>' + esc(l.short || l.name) + "</span>"; }).join("") + "</div>";
    const html = '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>模型の切り口</title><style>' +
      '@page{size:A4 landscape;margin:10mm}body{font-family:"BIZ UDPGothic","Hiragino Kaku Gothic ProN",sans-serif;margin:0;color:#1f2a33}' +
      "h1{font-size:22px;margin:0 0 4px}.sub{font-size:14px;margin:0 0 6px}.row{display:flex;gap:24px;font-size:15px;margin:4px 0 8px}.row span{border-bottom:1px solid #999;min-width:200px;display:inline-block}" +
      "img{width:100%;max-height:120mm;object-fit:contain;border:1px solid #ccc;border-radius:6px}.lg{display:flex;flex-wrap:wrap;gap:10px;font-size:13px;margin:6px 0}.lg i{display:inline-block;width:14px;height:14px;border:1px solid #555;margin-right:3px;vertical-align:-2px}" +
      ".memo{margin-top:8px;font-size:15px}.memo div{border-bottom:1px solid #bbb;height:26px}@media print{button{display:none}}</style></head><body>" +
      "<h1>" + (blank ? "模型の切り口：地層を予想して色をぬろう" : "模型の切り口（地層のようす）") + "</h1>" +
      '<p class="sub">' + esc(S.site.title) + "　　" + (blank ? "※白い切り口に、地層の重なりを予想してかきこもう。柱は本物のボーリング資料です。" : "※ボーリング資料からの推定です。") + "　高さの強調：×" + S.ve + "</p>" +
      '<div class="row">月　日（　）<span></span>名前・班：<span style="min-width:320px"></span></div>' +
      '<img src="' + img + '" alt="模型の切り口">' + legend +
      '<div class="memo">予想したわけ・気づいたこと<div></div><div></div><div></div></div>' +
      '<button onclick="print()" style="margin-top:10px;font-size:16px;padding:6px 16px">🖨 印刷する</button></body></html>';
    if (w) { w.document.write(html); w.document.close(); } else download("模型の切り口-" + stamp() + ".html", html, "text/html");
  }

  // ---------- 断面図の予想ワークシート（印刷用） ----------
  function printWorksheet() {
    if (!secView || !secView.data || $("sectionSheet").classList.contains("hidden")) {
      flashHint("🖨 先に「✂️ 断面図を作成」で断面図をつくってから押してください");
      return;
    }
    // 印刷用に、大きな断面図を別にかく（予想の線・答え・大地のでき方は入れない。たては図いっぱいに強調）
    const off = document.createElement("canvas"); off.width = 2400; off.height = 1100;
    const v = new C.SectionView(off, { site: S.site });
    Object.assign(v, { data: secView.data, strokes: [], dpr: 2, reversed: secView.reversed, showBores: true, showNames: secView.showNames, connect: false, showModel: false, stage: 0, veFixed: 0, hScale: 1, zoom: 1, pan: 0.5 });
    v.draw();
    const img = off.toDataURL("image/png");
    const legend = S.site.layers.map((l) => '<span><i style="background:' + l.color + '"></i>' + esc(l.short || l.name) + "</span>").join("");
    const html = '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>断面図の予想ワークシート</title><style>' +
      'body{font-family:"BIZ UDPGothic",sans-serif;margin:16mm;color:#222}h1{font-size:20px;margin:0 0 6px}.row{display:flex;gap:16px;font-size:14px;margin-bottom:8px}.row span{flex:1;border-bottom:1px solid #333;padding-bottom:2px}' +
      'img{width:100%;border:1px solid #999}.lg{font-size:12px;margin:6px 0}.lg span{margin-right:10px;white-space:nowrap}.lg i{display:inline-block;width:14px;height:10px;margin-right:3px;border:1px solid #555}' +
      '.box{border:1px solid #333;min-height:28mm;margin-top:6px;padding:4px;font-size:13px}@media print{button{display:none}}</style></head><body>' +
      "<h1>断面図の予想ワークシート　" + esc(S.site.title) + "</h1>" +
      '<div class="row"><span>　年　組　名前</span><span>断面 ' + esc($("secInfo").textContent) + "</span></div>" +
      "<p style=\"font-size:14px;margin:4px 0\">① 柱と柱の<b>同じ地層</b>を、色えんぴつで線でつないで、地層の広がりを予想しよう。</p>" +
      '<img src="' + img + '"><div class="lg">地層の色：' + legend + "</div>" +
      '<div class="box">② そう考えた理由（どの柱の、どの層を手がかりにした？）</div>' +
      '<div class="box">③ 答え合わせで分かったこと（予想と同じ所・ちがった所）</div>' +
      '<p style="font-size:11px;color:#666">出典：国土地理院（地形）／国土地盤情報データベース（ボーリング柱状図）。地下の地層はボーリング資料からの推定です。</p>' +
      '<button onclick="print()">🖨 印刷する</button></body></html>';
    const w = window.open("", "_blank");
    if (w) { w.document.write(html); w.document.close(); setTimeout(() => { try { w.print(); } catch (e) { /* 手で印刷 */ } }, 600); }
    else download("断面図ワークシート-" + stamp() + ".html", html, "text/html");
  }

  // ---------- 流域・分水界（雨水がどこへ流れるか） ----------
  //  模型の標高から、1マスごとに「いちばん急に下る となりのマス」へ水が流れるとして計算する。
  //  くぼ地は先に水でうめて（あふれる所まで高くして）、必ず模型のはしまで流れ出るようにする。
  function computeBasins() {
    if (S.basin && S.basin.site === S.site.id && S.basin.half === S.site.half) return S.basin;
    const g = S.grid, N = g.n + 1, M = N * N, h = g.ground;
    const f = new Float64Array(M), done = new Uint8Array(M);
    // 小さい順に取り出せる入れもの（ヒープ）
    const hk = new Int32Array(M), hv = new Float64Array(M); let hn = 0;
    const push = (k, v) => { let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hv[p] <= v) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v; };
    const pop = () => { const k = hk[0], lk = hk[--hn], lv = hv[hn]; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= hn) break; if (c + 1 < hn && hv[c + 1] < hv[c]) c++; if (hv[c] >= lv) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; } hk[i] = lk; hv[i] = lv; return k; };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (i === 0 || j === 0 || i === N - 1 || j === N - 1) { const k = j * N + i; f[k] = h[k]; done[k] = 1; push(k, f[k]); }
    const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];
    while (hn) {
      const k = pop(), i = k % N, j = (k - i) / N;
      for (let q = 0; q < 8; q++) {
        const ii = i + DI[q], jj = j + DJ[q];
        if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
        const kk = jj * N + ii; if (done[kk]) continue;
        done[kk] = 1; f[kk] = Math.max(h[kk], f[k] + 1e-4); push(kk, f[kk]);
      }
    }
    // 流れる先（いちばん急に下るとなり）
    const to = new Int32Array(M).fill(-1);
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const k = j * N + i; let best = 0;
      for (let q = 0; q < 8; q++) { const kk = (j + DJ[q]) * N + i + DI[q], sl = (f[k] - f[kk]) / (q < 4 ? 1 : 1.4142); if (sl > best) { best = sl; to[k] = kk; } }
    }
    // 低い順に、流れ出る出口（模型のはし）の番号をつける＝同じ番号が同じ流域
    const order = Array.from({ length: M }, (_, k) => k).sort((a, b) => f[a] - f[b]);
    const lab = new Int32Array(M), acc = new Float32Array(M);
    for (const k of order) lab[k] = to[k] < 0 ? k : lab[to[k]];
    for (let o = M - 1; o >= 0; o--) { const k = order[o]; acc[k] += 1; if (to[k] >= 0) acc[to[k]] += acc[k]; }
    // 大きい流域だけ色をつける（小さいものは、模型のはしの斜面など）
    const area = new Map(); for (let k = 0; k < M; k++) area.set(lab[k], (area.get(lab[k]) || 0) + 1);
    const big = Array.from(area.entries()).filter(([, a]) => a >= M * 0.03).sort((a, b) => b[1] - a[1]).slice(0, 7);
    const color = new Map(big.map(([l], idx) => [l, idx]));
    // 学校（まん中）にふった雨の通り道
    const c0 = Math.round((N - 1) / 2), path = [];
    for (let k = c0 * N + c0, guard = 0; k >= 0 && guard < M; k = to[k], guard++) path.push(k);
    S.basin = { site: S.site.id, half: S.site.half, N, lab, acc, color, big, path, M };
    return S.basin;
  }
  const BASIN_COLORS = ["#e4572e", "#2e86ab", "#76b041", "#f1a208", "#9b5de5", "#00a6a6", "#d81159"];
  function drawBasinOnMap(ctx, W, H) {
    const b = computeBasins(), N = b.N, size = 1024;
    if (!b.cv) {
      const cv = document.createElement("canvas"); cv.width = cv.height = size;
      const c = cv.getContext("2d"), img = c.createImageData(size, size);
      const cell = (x, y) => Math.min(N - 1, Math.round((y / (size - 1)) * (N - 1))) * N + Math.min(N - 1, Math.round((x / (size - 1)) * (N - 1)));
      const rgb = BASIN_COLORS.map((hx) => [1, 3, 5].map((p) => parseInt(hx.substr(p, 2), 16)));
      const streamMin = b.M * 0.008;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const k = cell(x, y), ci = b.color.get(b.lab[k]), o = (y * size + x) * 4;
        let r = 0, gg = 0, bb = 0, a = 0;
        if (ci != null) { [r, gg, bb] = rgb[ci]; a = 70; }
        // 分水界：となりと流域がちがう所（色のついた流域どうしの境目）
        const kr = cell(Math.min(size - 1, x + 2), y), kd = cell(x, Math.min(size - 1, y + 2));
        if (ci != null && (b.lab[kr] !== b.lab[k] && b.color.has(b.lab[kr]) || b.lab[kd] !== b.lab[k] && b.color.has(b.lab[kd]))) { r = 60; gg = 20; bb = 10; a = 235; }
        // 水が集まって流れる道
        else if (b.acc[k] > streamMin) { r = 20; gg = 90; bb = 230; a = 200; }
        img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = bb; img.data[o + 3] = a;
      }
      c.putImageData(img, 0, 0);
      b.cv = cv;
    }
    ctx.drawImage(b.cv, 0, 0, W, H);
    // 学校にふった雨の通り道（太い矢印の線）
    const px = (k) => { const i = k % N, j = (k - i) / N; return [(i / (N - 1)) * W, (j / (N - 1)) * H]; };
    if (b.path.length > 1) {
      ctx.save(); ctx.lineJoin = ctx.lineCap = "round";
      const lw = Math.max(4, W / 250);
      ctx.beginPath(); b.path.forEach((k, n) => { const [x, y] = px(k); n ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.strokeStyle = "#fff"; ctx.lineWidth = lw * 2; ctx.stroke();
      ctx.strokeStyle = "#0b3d91"; ctx.lineWidth = lw; ctx.stroke();
      // 矢じるし
      for (let n = 8; n < b.path.length; n += 16) {
        const [x0, y0] = px(b.path[n - 4]), [x1, y1] = px(b.path[n]), ang = Math.atan2(y1 - y0, x1 - x0), L = lw * 3.2;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - L * Math.cos(ang - 0.5), y1 - L * Math.sin(ang - 0.5)); ctx.lineTo(x1 - L * Math.cos(ang + 0.5), y1 - L * Math.sin(ang + 0.5)); ctx.closePath();
        ctx.fillStyle = "#0b3d91"; ctx.fill();
      }
      const [sx, sy] = px(b.path[0]);
      ctx.beginPath(); ctx.arc(sx, sy, lw * 2.2, 0, Math.PI * 2); ctx.fillStyle = "#0b3d91"; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = lw * 0.6; ctx.stroke();
      ctx.restore();
    }
  }
  function basinCard(on) {
    if (!on) return showCard("basinCard", false);
    const b = computeBasins(), el = fcard("basinCard", "💧 流域（雨水の行き先）");
    const end = b.path[b.path.length - 1], N = b.N, i = end % N, j = (end - i) / N;
    const dx = i / (N - 1) - 0.5, dz = j / (N - 1) - 0.5;
    const dirs = ["東", "南東", "南", "南西", "西", "北西", "北", "北東"];
    const dir = dirs[(Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) + 8) % 8];
    const km = (b.path.length * (2 * S.site.half) / (N - 1) / 1000).toFixed(1);
    el.querySelector(".fc-body").innerHTML =
      '<p><b>流域</b>：雨がふったとき、同じ川に集まってくる範囲。<b>同じ色の所にふった雨は、同じ出口へ流れていきます。</b></p>' +
      '<ul class="geo-list"><li><i style="background:#3c140a"></i><span><b>こい線＝分水界</b>（水の流れる向きが分かれる、尾根のような所）</span></li>' +
      '<li><i style="background:#145ae6"></i><span>青い線＝水が集まって流れる道（谷）</span></li>' +
      '<li><i style="background:#0b3d91;border-radius:50%"></i><span>太い矢印＝<b>学校にふった雨の通り道</b>。約' + km + 'km流れて、模型の<b>' + dir + '</b>のはしから出ていきます</span></li></ul>' +
      '<p class="hint">※ 模型の標高から計算した、おおよその流れです。下水道や水路は入っていません。模型の外の流れはわかりません。</p>';
    showCard("basinCard", true);
  }

  /** 折れ線を、切れ目のない1本の帯（三角形のならび）にする。pts:[{x,y,z}] */
  function stripInto(arr, pts, hw, dy) {
    const n = pts.length;
    if (n < 2) return;
    const L = [], R = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let dx = b.x - a.x, dz = b.z - a.z; const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
      const p = pts[i];
      L.push([p.x - dz * hw, p.y + dy, p.z + dx * hw]); R.push([p.x + dz * hw, p.y + dy, p.z - dx * hw]);
    }
    for (let i = 0; i < n - 1; i++) for (const v of [L[i], L[i + 1], R[i + 1], L[i], R[i + 1], R[i]]) arr.push(...v);
  }
  /** 川・谷戸を、地図の画像に直接かく（地形にぴったり沿った、切れ目のない1本の線になる） */
  function drawLinesOnMap(ctx, W, H) {
    const half = S.site.half, sx = W / (2 * half), sy = H / (2 * half);
    const path = (pts) => {
      ctx.beginPath();
      pts.forEach((p, i) => { const x = (p.x + half) * sx, y = (p.z + half) * sy; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    };
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    const px = (m) => Math.max(2, m * sx); // m（メートル）→ 画像の点の数
    const wR = Math.max(10, half * 0.012), wY = Math.max(8, half * 0.009);
    const strokeAll = (list, w, color) => {
      // まず白いふちを全部、そのあと色の線を全部（つなぎ目に白が出ないように）
      ctx.strokeStyle = "rgba(255,255,255,0.95)";
      for (const l of list) { ctx.lineWidth = px(w * (l.major === false ? 0.5 : 1)) + px(w * 0.5); path(l.pts); ctx.stroke(); }
      ctx.strokeStyle = color;
      for (const l of list) { ctx.lineWidth = px(w * (l.major === false ? 0.5 : 1)); path(l.pts); ctx.stroke(); }
    };
    if (S.showYato) strokeAll([].concat(...yatoList().map((y) => y.lines.map((pts) => ({ pts })))), wY, "#14b8a6");
    if (S.showRivers && S.rivers) strokeAll(S.rivers, wR, "#1565ff");
    if (S.showRails && S.rails) drawRails(ctx, path, px, Math.max(9, half * 0.0095), sx, sy, half);
  }
  /** 線路をかく：JR線＝黒いふちの中に白と黒が交互、JR以外＝黒い線に はしごの横線、トンネル＝点線 */
  function drawRails(ctx, path, px, w, sx, sy, half) {
    const list = S.rails;
    ctx.save();
    ctx.lineCap = "butt"; ctx.lineJoin = "round";
    // 下じき（白いふち）で、航空写真の上でも見えるように
    ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.setLineDash([]);
    for (const l of list) if (!l.tunnel) { ctx.lineWidth = px(l.jr ? w * 1.6 : w * 1.2); path(l.pts); ctx.stroke(); }
    for (const l of list) {
      if (l.tunnel) { ctx.strokeStyle = "rgba(40,40,40,0.85)"; ctx.lineWidth = px(w * 0.35); ctx.setLineDash([px(w * 1.2), px(w * 0.9)]); path(l.pts); ctx.stroke(); ctx.setLineDash([]); continue; }
      if (l.jr) {
        ctx.strokeStyle = "#111"; ctx.lineWidth = px(w); path(l.pts); ctx.stroke();
        ctx.strokeStyle = "#fff"; ctx.lineWidth = px(w * 0.55); ctx.setLineDash([px(w * 2.4), px(w * 2.4)]); path(l.pts); ctx.stroke(); ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = "#111"; ctx.lineWidth = px(w * 0.35); path(l.pts); ctx.stroke();
        // はしごの横線：線にそって一定の間かくで、直角に短い線
        const gap = w * 2.2, tick = w * 0.75; let carry = 0;
        ctx.lineWidth = px(w * 0.22); ctx.beginPath();
        for (let i = 0; i < l.pts.length - 1; i++) {
          const a = l.pts[i], b = l.pts[i + 1], len = Math.hypot(b.x - a.x, b.z - a.z); if (!len) continue;
          const ux = (b.x - a.x) / len, uz = (b.z - a.z) / len;
          let d = gap - carry;
          for (; d <= len; d += gap) {
            const cx = a.x + ux * d, cz = a.z + uz * d;
            ctx.moveTo((cx - uz * tick + half) * sx, (cz + ux * tick + half) * sy);
            ctx.lineTo((cx + uz * tick + half) * sx, (cz - ux * tick + half) * sy);
          }
          carry = (carry + len) % gap;
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  function setRelief(mode) {
    S.relief = mode;
    $("reliefSelect").value = mode;
    if (mode === "shade") { ambient.intensity = 0.3; sun.intensity = 0.95; sun.position.set(-1, 0.55, -0.6); }
    else { ambient.intensity = 0.58; sun.intensity = 0.55; sun.position.set(-0.6, 1, 0.45); }
    applyTexture();
    buildAll();
    updateReliefLegend();
  }
  function updateReliefLegend() {
    const box = $("reliefLegend");
    const m = S.relief;
    if (!["color", "contour", "terrace"].includes(m)) { box.classList.add("hidden"); return; }
    const { st, lo, hi } = bandRange();
    const closed = store.get("chisou3d:rlClosed", false);
    box.classList.toggle("closed", closed);
    let html = '<button type="button" class="rl-toggle" id="rlToggle">' + (closed ? "🎨 標高の色 ▸" : "✕ 閉じる") + '</button><div class="rl-title">標高（海面からの高さ）</div>';
    if (m === "contour") {
      html += '<div class="rl-note">細い線：' + st + "mごと<br>太い線：" + st * 2 + "mごと<br>線と線の間が<b>せまい所ほど急な坂</b></div>";
    } else {
      html += '<div class="rl-bar">';
      for (let v = hi - st; v >= lo; v -= st) {
        const c = colorRamp(m === "terrace" ? (v + st / 2 - lo) / (hi - lo) : (v + st / 2 - lo) / (hi - lo));
        html += '<div class="rl-row"><span class="rl-sw" style="background:rgb(' + c.join(",") + ')"></span><span>' + v + "〜" + (v + st) + "m</span></div>";
      }
      html += "</div>";
      if (m === "terrace") html += '<div class="rl-note">1段 = ' + st + "m</div>";
    }
    box.innerHTML = html;
    box.classList.remove("hidden");
    $("rlToggle").onclick = () => { store.set("chisou3d:rlClosed", !store.get("chisou3d:rlClosed", false)); updateReliefLegend(); };
  }

  function localReliefCanvas() {
    const size = 512, cv = document.createElement("canvas");
    cv.width = cv.height = size;
    const ctx = cv.getContext("2d"), img = ctx.createImageData(size, size);
    const lo = S.stats.p02, hi = S.stats.p98, half = S.site.half;
    const stops = [[0, [49, 110, 170]], [0.2, [90, 175, 190]], [0.4, [140, 200, 120]], [0.6, [230, 220, 110]], [0.8, [220, 150, 80]], [1, [170, 90, 60]]];
    const ramp = (t) => {
      t = Math.min(1, Math.max(0, t));
      for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
        const [t0, c0] = stops[i - 1], [t1, c1] = stops[i], f = (t - t0) / (t1 - t0);
        return c0.map((v, k) => v + (c1[k] - v) * f);
      }
      return stops[stops.length - 1][1];
    };
    const d = (2 * half) / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const wx = -half + (x + 0.5) * d, wz = -half + (y + 0.5) * d;
      const h = groundAt(wx, wz);
      const dx = groundAt(Math.min(half, wx + d), wz) - groundAt(Math.max(-half, wx - d), wz);
      const dz = groundAt(wx, Math.min(half, wz + d)) - groundAt(wx, Math.max(-half, wz - d));
      const shade = Math.max(0.55, Math.min(1.2, 1 + (-dx * 0.7 - dz * 0.7) / (2 * d) * 0.8));
      const c = ramp((h - lo) / (hi - lo));
      const k = (y * size + x) * 4;
      img.data[k] = c[0] * shade; img.data[k + 1] = c[1] * shade; img.data[k + 2] = c[2] * shade; img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    // 等高線 5mごと
    ctx.strokeStyle = "rgba(60,40,20,0.35)";
    ctx.lineWidth = 1;
    const step = 5;
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      const wx = -half + (x + 0.5) * d, wz = -half + (y + 0.5) * d;
      const a = Math.floor(groundAt(wx, wz) / step), b = Math.floor(groundAt(wx + d, wz) / step), c = Math.floor(groundAt(wx, wz + d) / step);
      if (a !== b || a !== c) ctx.fillRect(x, y, 1, 1);
    }
    return cv;
  }

  // ---------- マウスをのせた所の標高 ----------
  function bindHoverElevation() {
    const el = renderer.domElement, box = $("elevTip");
    let pending = null;
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || e.buttons) { box.classList.add("hidden"); return; }
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = null;
        rayFrom(e);
        const p = pickGround();
        if (!p) { box.classList.add("hidden"); return; }
        const h = groundAt(p.x, p.z);
        box.textContent = "地面の標高 約" + Math.round(h) + "m";
        box.style.left = e.clientX + 16 + "px";
        box.style.top = e.clientY + 14 + "px";
        box.classList.remove("hidden");
      });
    });
    el.addEventListener("pointerleave", () => box.classList.add("hidden"));
    el.addEventListener("pointerdown", () => box.classList.add("hidden"));
  }

  // ---------- タップ（クリック）の処理 ----------
  function bindTap() {
    const el = renderer.domElement;
    let down = null;
    el.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: Date.now() }; });
    el.addEventListener("pointerup", (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = Date.now() - down.t < 600;
      down = null;
      if (moved < 8 && quick) handleTap(e);
    });
  }
  const raycaster = new THREE.Raycaster();
  function rayFrom(e) {
    const r = renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(v, camera);
  }
  function shown(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
  function clippedAway(pt) { return S.clipPlanes.some((pl) => pl.distanceToPoint(pt) < -1); }
  function pickObject() {
    const hits = raycaster.intersectObjects([groups.section, groups.bores, groups.notes, groups.yato, groups.lore, groups.walls], true);
    for (const h of hits) {
      const onCut = h.object.userData.pick && h.object.userData.pick.type === "cutbore"; // 切り口の上の柱は、切られない
      const onSec = h.object.parent && h.object.parent.parent === groups.section; // 切り口の面そのものも切られない
      if (!shown(h.object) || (!onCut && !onSec && clippedAway(h.point))) continue;
      if (h.object.userData.faceLayer) {
        const li = h.object.userData.faceLayer[h.faceIndex];
        return li == null ? null : { type: "strata", li, x: h.point.x, z: h.point.z };
      }
      for (let o = h.object; o; o = o.parent) if (o.userData.pick) return o.userData.pick;
    }
    return null;
  }
  function pickGround() {
    const hits = raycaster.intersectObject(terrain, false);
    for (const h of hits) if (!clippedAway(h.point)) return { x: h.point.x, z: h.point.z };
    return null;
  }
  function handleTap(e) {
    rayFrom(e);
    const obj = pickObject();
    if (obj && obj.type === "lore") return showLore(obj.id);
    if (S.boreSel) {
      if (!obj || obj.type !== "bore") return flashHint("📍 柱の旗（🔍や●）をタップしてえらんでね");
      S.boreSel.has(obj.id) ? S.boreSel.delete(obj.id) : S.boreSel.add(obj.id);
      buildBores(); updateSelBar();
      return;
    }
    if (S.digOn && (S.mode === "view" || S.mode === "dig") && !(obj && obj.type === "bore")) { const p = pickGround(); if (p) digAt(p); return; }
    if (obj && obj.type === "cutbore") return showBore(obj.id); // 切り口の本物の柱 → くわしい柱状図
    if (obj && obj.type === "strata" && (S.mode === "view" || (S.mode === "cut" && S.section))) return showLayerInfo(obj.li, obj.x, obj.z);
    if (obj && obj.type === "bore" && S.mode === "cut") return showBore(obj.id);
    if (S.mode === "view") {
      if (obj && obj.type === "bore") showBore(obj.id);
      else if (obj && obj.type === "note") showNote(obj.id);
      else if (obj && obj.type === "yato") showYato(obj.id);
      return;
    }
    if (S.mode === "cut") {
      if (S.section) return; // 切ったあとは「✂️ 切り直す」から
      const p = pickGround();
      if (!p) return;
      // タップした所を通るように、赤い線を動かす（向きはそのまま）
      const g = S.cutGuide, nx = -Math.sin(g.ang), nz = Math.cos(g.ang);
      g.off = p.x * nx + p.z * nz;
      syncCutGuideUI(); buildCutGuide();
      return;
    }
    if (S.mode === "section") {
      if (S.section) { flashHint("✂️ 別の断面をつくるときは、断面図の「✂️ 線を引き直す」を押してね"); return; }
      const pts = S.sectionPts;
      let p = null;
      if (obj && obj.type === "bore") {
        const i = pts.findIndex((q) => q.boreId === obj.id);
        if (i >= 0) { pts.splice(i, 1); updatePickBar(); return; } // もう一度タップで取り消し
        const b = S.bores.find((x) => x.id === obj.id); if (b) p = { x: b.x, z: b.z, boreId: b.id };
      }
      if (!p) p = pickGround();
      if (!p) return;
      const last = pts[pts.length - 1];
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 20) { flashHint("もう少しはなれた所をタップしてください"); return; }
      if (pts.length >= 8) { flashHint("えらべるのは8か所までです"); return; }
      pts.push(p);
      updatePickBar();
      return;
    }
    if (S.mode === "note") {
      if (obj && obj.type === "note") return showNote(obj.id);
      const p = pickGround();
      if (p) openNoteDialog(p);
      return;
    }
    if (S.mode === "edit") {
      if (obj && obj.type === "bore") return openBoreDialog(S.bores.find((b) => b.id === obj.id));
      const p = pickGround();
      if (p) { const ll = S.frame.toLatLon(p.x, p.z); openBoreDialog(null, ll); }
    }
  }

  // ---------- 断面 ----------
  const LETTERS = "ABCDEFGH";
  /** pts: タップした点（2つ以上）。2点ならまっすぐ模型のはしまで、3点以上ならその点を順につなぐ折れ線 */
  function makeSection(pts, keepView) {
    const half = S.site.half;
    let path = pts;
    if (pts.length === 2) {
      // 線を模型のはしまでのばす
      const [a, b] = pts;
      const len = Math.hypot(b.x - a.x, b.z - a.z), ux = (b.x - a.x) / len, uz = (b.z - a.z) / len;
      let t0 = -Infinity, t1 = Infinity;
      for (const [p, u] of [[a.x, ux], [a.z, uz]]) {
        if (Math.abs(u) < 1e-9) continue;
        const ta = (-half - p) / u, tb = (half - p) / u;
        t0 = Math.max(t0, Math.min(ta, tb));
        t1 = Math.min(t1, Math.max(ta, tb));
      }
      t0 += 0.5; t1 -= 0.5;
      path = [{ x: a.x + ux * t0, z: a.z + uz * t0 }, { x: a.x + ux * t1, z: a.z + uz * t1 }];
    }
    const segs = [];
    let total = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const p = path[i], q = path[i + 1], len = Math.hypot(q.x - p.x, q.z - p.z);
      segs.push({ x: p.x, z: p.z, ux: (q.x - p.x) / len, uz: (q.z - p.z) / len, len, d0: total });
      total += len;
    }
    const M = 300, samples = [];
    for (let i = 0; i <= M; i++) {
      const d = (total * i) / M;
      const sg = segs.find((g) => d <= g.d0 + g.len + 1e-6) || segs[segs.length - 1];
      const t = d - sg.d0, x = sg.x + sg.ux * t, z = sg.z + sg.uz * t;
      const sm = GL.sampleModel(S.model, x, z);
      samples.push({ d, x, z, g: sm.g, tops: sm.tops, bots: sm.bots, rawB: sm.rawB, eros: sm.eros });
    }
    const first = path[0], lastP = path[path.length - 1];
    const ol = Math.hypot(lastP.x - first.x, lastP.z - first.z) || 1;
    if (!keepView) S.sectionFlip = false;
    S.section = { pts, segs, length: total, samples, straight: pts.length === 2,
      start: first, ux: (lastP.x - first.x) / ol, uz: (lastP.z - first.z) / ol };
    buildSectionRibbon();
    applySectionClip();
    buildPeelChecks();
    if (!S.section.straight && S.opacity > 0.45 && S.savedOpacity == null) {
      // 折れ線では模型を切れないので、地面をすきとおらせて断面を見せる
      S.savedOpacity = S.opacity;
      setOpacity(0.35);
    }
    if (!keepView) {
      // 断面を作る前に見ていた位置を覚えておく（断面を消したら、そこにもどす）
      if (!S.preSectionView) S.preSectionView = { pos: camera.position.clone(), target: controls.target.clone() };
      // 断面が正面に見えるようにカメラを動かす
      const mid = samples[Math.floor(M / 2)];
      const avg = samples.reduce((s2, p) => s2 + p.g, 0) / samples.length;
      const sec = S.section, sgn = S.sectionFlip ? -1 : 1;
      const nx = sec.uz * sgn, nz = -sec.ux * sgn;
      const span = Math.max(ol, total * 0.6) * (sec.straight ? 1 : 1.35);
      const t = new THREE.Vector3(mid.x, avg * S.ve * 0.85, mid.z);
      controls.target.copy(t);
      camera.position.set(t.x - nx * span * 0.95, t.y + span * 0.3, t.z - nz * span * 0.95);
    }
    updateMarkers();
    if (S.mode === "cut") {
      $("cutBar").classList.remove("hidden");
      $("cutGuideBar").classList.add("hidden");
      disposeGroup(groups.guide);
      setHint("");
      return;
    }
    openSectionSheet();
    setHint(pts.length < 8 ? "✂️ 続けてタップすると線をのばせます（3本以上のボーリングをつなげられます）" : "");
  }

  /** 断面の線に(x,z)を投影：{d:線にそった距離, off:線からのはなれ} */
  function projectOnSection(x, z, sec) {
    let best = null;
    for (const g of (sec || S.section).segs) {
      const rx = x - g.x, rz = z - g.z;
      const t = Math.max(0, Math.min(g.len, rx * g.ux + rz * g.uz));
      const off = Math.hypot(rx - g.ux * t, rz - g.uz * t);
      if (!best || off < best.off) best = { d: g.d0 + t, off, t, len: g.len };
    }
    return best;
  }

  function buildSectionRibbon() {
    disposeGroup(groups.section);
    if (!S.section) return;
    groups.section.add(wallMesh(S.section.samples));
    for (const m of groups.section.children[0].children.map((c) => c.material)) { m.clippingPlanes = []; clipMats.delete(m); m.needsUpdate = true; }
    if (S.cutNoData) groups.section.add(noDataOverlay(S.section));
    if (S.cutReal) groups.section.add(realBoresOnCut(S.section));
  }
  const noClip = (m) => { m.clippingPlanes = []; return m; };
  /** 切り口の面より少しだけ手前（切り落とした側）にずらす量。まっすぐの断面のときだけ */
  function cutOffset(sec, dist) {
    if (!sec.straight) return { x: 0, z: 0 };
    const sgn = S.sectionFlip ? -1 : 1;
    return { x: -sec.uz * sgn * dist, z: sec.ux * sgn * dist };
  }
  /** 切り口のうち、近くのボーリングが届いていない深さ（資料がない所）を灰色でおおう */
  function noDataOverlay(sec) {
    const ve = S.ve, R = Math.max(200, S.site.half * 0.2), base = S.model.base;
    const floorAt = (p) => {
      let f = Infinity;
      for (const b of S.bores) if (!isNaN(b.elev) && Math.hypot(b.x - p.x, b.z - p.z) < R) f = Math.min(f, b.elev - b.depth);
      return isFinite(f) ? Math.min(f, p.g) : p.g; // 近くに柱がなければ、地面から下は全部「資料なし」
    };
    const sm = sec.samples, fl = sm.map(floorAt), o = cutOffset(sec, 1.5);
    const pos = [];
    for (let i = 0; i < sm.length - 1; i++) {
      const a = sm[i], b = sm[i + 1], fa = fl[i], fb = fl[i + 1];
      if (fa <= base + 0.01 && fb <= base + 0.01) continue;
      const v = [[a.x, fa, a.z], [b.x, fb, b.z], [b.x, base, b.z], [a.x, base, a.z]];
      for (const t of [0, 1, 2, 0, 2, 3]) pos.push(v[t][0] + o.x, v[t][1] * ve, v[t][2] + o.z);
    }
    const grp = new THREE.Group();
    if (!pos.length) return grp;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const mat = noClip(new THREE.MeshBasicMaterial({ color: 0xdfe4e8, transparent: true, opacity: 0.88, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, depthWrite: false }));
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = 5;
    grp.add(mesh);
    // 説明の文字：灰色がいちばん広い所に
    let bi = 0, bh = -1;
    fl.forEach((f, i) => { if (f - base > bh) { bh = f - base; bi = i; } });
    if (bh > 3) {
      const p = sm[bi];
      const lab = makeLabel("ここから下は ボーリングの資料がありません\n（模型の地層は 仮においたもの）", { bg: "rgba(255,255,255,0.92)", color: "#5a6873", size: 13 });
      noClip(lab.material);
      lab.position.set(p.x + o.x * 3, ((fl[bi] + base) / 2) * ve, p.z + o.z * 3);
      grp.add(lab);
    }
    return grp;
  }
  /** 切り口の近くの本物の柱状図を、切り口の面の上にうつしてかく（推定ではない所がわかるように） */
  function realBoresOnCut(sec) {
    const ve = S.ve, near = Math.max(60, S.site.half * 0.08), w = Math.max(10, S.site.half * 0.014);
    const grp = new THREE.Group();
    const pos = [], col = [], lines = [];
    const c = new THREE.Color();
    const placed = [], o = cutOffset(sec, 3);
    let labels = 0;
    const list = S.bores.map((b) => ({ b, p: projectOnSection(b.x, b.z, sec) }))
      .filter(({ b, p }) => !isNaN(b.elev) && p.off <= near && !(sec.straight && (p.t <= 0 || p.t >= p.len)))
      .sort((x, y) => x.p.off - y.p.off);
    for (const { b, p } of list) {
      if (placed.some((d) => Math.abs(d - p.d) < w * 1.6)) continue; // 重なる柱は、線に近い方だけ
      placed.push(p.d);
      const sg = sec.segs.find((g) => p.d <= g.d0 + g.len + 1e-6) || sec.segs[sec.segs.length - 1];
      const t = p.d - sg.d0, x = sg.x + sg.ux * t + o.x, z = sg.z + sg.uz * t + o.z;
      const ex = sg.ux * w / 2, ez = sg.uz * w / 2;
      const bp = [], bc = [], bpat = [], buv = [];
      const e = boreTop(b);
      for (const s2 of b.segs) {
        const top = (e - s2.from) * ve, bot = (e - s2.to) * ve;
        c.set(segColor(s2));
        const sp = patOf(s2), pn = C.Pattern.num(sp), pw = sp && sp.weak ? 1 : 0;
        const v = [[x - ex, top, z - ez], [x + ex, top, z + ez], [x + ex, bot, z + ez], [x - ex, bot, z - ez]], uq = [0, w, w, 0];
        for (const k of [0, 1, 2, 0, 2, 3]) { bp.push(...v[k]); bc.push(c.r, c.g, c.b); bpat.push(pn, pw); buv.push(uq[k], v[k][1]); }
        lines.push(x - ex, bot, z - ez, x + ex, bot, z + ez);
      }
      // 柱ごとに1つの形にして、さわると くわしい柱状図が出るように
      const g1 = new THREE.BufferGeometry();
      g1.setAttribute("position", new THREE.Float32BufferAttribute(bp, 3));
      g1.setAttribute("color", new THREE.Float32BufferAttribute(bc, 3));
      g1.setAttribute("pat", new THREE.Float32BufferAttribute(bpat, 2));
      g1.setAttribute("puv", new THREE.Float32BufferAttribute(buv, 2));
      const m1 = new THREE.Mesh(g1, noClip(C.Pattern.material3d(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 }), w * 0.5)));
      m1.renderOrder = 6;
      m1.userData.pick = { type: "cutbore", id: b.id };
      grp.add(m1);
      const top = e * ve, bot = (e - b.depth) * ve;
      lines.push(x - ex, top, z - ez, x - ex, bot, z - ez, x + ex, top, z + ez, x + ex, bot, z + ez, x - ex, top, z - ez, x + ex, top, z + ez);
      if (labels++ < 6) { // 名札は、線に近い6本だけ（多いと読めないので）
        const lab = makeLabel("✔本物（線から" + Math.round(p.off) + "m）", { bg: "#1f5f99", color: "#fff", size: 11, bold: true });
        noClip(lab.material);
        lab.position.set(x, bot - 4, z);
        lab.center.set(0.5, 1.15);
        lab.userData.pick = { type: "cutbore", id: b.id };
        grp.add(lab);
      }
    }
    if (lines.length) {
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
      const ln = new THREE.LineSegments(lg, noClip(new THREE.LineBasicMaterial({ color: 0x0b2a44 })));
      ln.renderOrder = 7;
      grp.add(ln);
    }
    // 「推定」の表示
    const mid = sec.samples[Math.floor(sec.samples.length / 2)];
    let top = -Infinity; for (const smp of sec.samples) top = Math.max(top, smp.g);
    const note = makeLabel("⚠ 切り口の地層は、ボーリングの柱から推定したもの\n本当に分かっているのは「本物の柱」の所だけ", { bg: "#fff4d6", color: "#6b4a00", border: "#d4a017", size: 14, bold: true });
    noClip(note.material);
    note.position.set(mid.x, top * ve + 70, mid.z);
    grp.add(note);
    return grp;
  }

  function applySectionClip() {
    if (!S.section || !S.section.straight) return setClip([]);
    const sec = S.section, sgn = S.sectionFlip ? -1 : 1;
    // カメラを「切り落とした側」に置くと、Aが左・Bが右に見える向き
    const nrm = new THREE.Vector3(sec.uz * sgn, 0, -sec.ux * sgn);
    const plane = new THREE.Plane(nrm, -(nrm.x * sec.start.x + nrm.z * sec.start.z));
    setClip([plane]);
  }

  /** 「柱をえらんで断面」：えらんだ柱に A・B・C… のしるしをつけ、下のバーを更新 */
  /** 断面図を作る：えらんだ所（柱の旗または地面）と、「✅ 断面図をつくる」ボタン */
  function updatePickBar() {
    const pts = S.sectionPts;
    updateMarkers();
    $("pickInfo").textContent = pts.length ? "✂️ えらんだ所：" + pts.length + "か所（" + pts.map((q, i) => LETTERS[i]).join("→") + "）" + (pts.length < 2 ? "　あと1か所以上えらんでね" : "")
      : "✂️ 断面に使う柱の旗か地面を、つなぎたい順にタップ（2か所以上）";
    $("pickOk").disabled = pts.length < 2;
    $("pickUndo").disabled = $("pickClear").disabled = !pts.length;
    setHint(pts.length < 2 ? modeHint() : "✂️ えらび終わったら「✅ 断面図をつくる」（3か所以上えらぶと、その順に折れ線でつなぎます）");
  }
  function clearSection() {
    $("cutBar").classList.add("hidden");
    if (S.cutBlank) setTimeout(buildWalls, 0); // 切り口の色を消していたら、まわりのかべの色をもどす
    if (S.preSectionView) {
      // 断面を作る前に見ていた位置へ、なめらかにもどす
      const v = S.preSectionView, p0 = camera.position.clone(), t0 = controls.target.clone(), t1 = performance.now();
      S.preSectionView = null;
      const step = () => {
        const k = Math.min(1, (performance.now() - t1) / 600), e = k * k * (3 - 2 * k);
        camera.position.lerpVectors(p0, v.pos, e);
        controls.target.lerpVectors(t0, v.target, e);
        controls.update();
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }
    S.section = null;
    S.sectionPts = [];
    if (S.savedOpacity != null) { setOpacity(S.savedOpacity); S.savedOpacity = null; }
    disposeGroup(groups.section);
    setClip([]);
    updateMarkers();
    closeSectionSheet();
    buildPeelChecks();
  }

  function updateMarkers() {
    disposeGroup(groups.markers);
    const pts = [];
    S.sectionPts.forEach((p, i) => pts.push([LETTERS[i], p]));
    for (const [name, p] of pts) {
      const y = surfaceAt(p.x, p.z) * S.ve;
      const lab = makeLabel(name, { bg: "#d0342c", color: "#fff", bold: true, size: 16 });
      lab.material.clippingPlanes = [];
      lab.position.set(p.x, y + 15, p.z);
      groups.markers.add(lab);
    }
  }

  // 断面図（2D）
  let secView = null;
  function sectionKey() {
    return S.section.pts.map((p) => Math.round(p.x) + "," + Math.round(p.z)).join(";") + (isAB() ? "|ab" : "");
  }
  /** 断面図に出す範囲が「A〜Bだけ」か（2点で切ったときだけ選べる。はじめはA〜Bだけ） */
  function isAB() { return S.section && S.section.straight && S.secExtent !== "full"; }
  /** 断面図（2D）に使う断面：A〜Bだけ・折れ線のときは、はしの点（Aと最後の点）の外にも少し余白をつけて取り直す */
  function viewSection() {
    const sec = S.section;
    if (sec.straight && !isAB()) return sec; // 模型のはしまで：もう はしまである
    const half = S.site.half - 0.5, pts = sec.pts;
    let L0 = 0;
    for (let i = 0; i < pts.length - 1; i++) L0 += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    const pad = Math.min(150, Math.max(20, L0 * 0.05));
    // p を q と反対の向きへ pad だけのばす（模型の外には出さない）
    const ext = (p, q) => {
      const len = Math.hypot(p.x - q.x, p.z - q.z) || 1, ux = (p.x - q.x) / len, uz = (p.z - q.z) / len;
      let t = pad;
      if (Math.abs(ux) > 1e-9) t = Math.min(t, ((ux > 0 ? half : -half) - p.x) / ux);
      if (Math.abs(uz) > 1e-9) t = Math.min(t, ((uz > 0 ? half : -half) - p.z) / uz);
      t = Math.max(0, t);
      return { x: p.x + ux * t, z: p.z + uz * t };
    };
    const n = pts.length, e0 = ext(pts[0], pts[1]), e1 = ext(pts[n - 1], pts[n - 2]);
    // まっすぐのときは1本の線のまま（はしの柱が区切り目で落ちないように）
    const path = sec.straight ? [e0, e1] : [e0, ...pts.map((p) => ({ x: p.x, z: p.z })), e1];
    const segs = [];
    let total = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const p = path[i], q = path[i + 1], len = Math.hypot(q.x - p.x, q.z - p.z);
      if (len < 1e-6) continue;
      segs.push({ x: p.x, z: p.z, ux: (q.x - p.x) / len, uz: (q.z - p.z) / len, len, d0: total });
      total += len;
    }
    const M = 400, samples = [];
    for (let i = 0; i <= M; i++) {
      const d = (total * i) / M;
      const sg = segs.find((g) => d <= g.d0 + g.len + 1e-6) || segs[segs.length - 1];
      const t = d - sg.d0, x = sg.x + sg.ux * t, z = sg.z + sg.uz * t;
      const sm = GL.sampleModel(S.model, x, z);
      samples.push({ d, x, z, g: sm.g, tops: sm.tops, bots: sm.bots, rawB: sm.rawB, eros: sm.eros });
    }
    const a = path[0], b = path[path.length - 1], ol = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { pts, segs, length: total, samples, straight: sec.straight, start: a, ux: (b.x - a.x) / ol, uz: (b.z - a.z) / ol };
  }
  function openSectionSheet() {
    if (S.mode === "cut") return; // 「模型を切る」では断面図（2D）は出さない
    const sec = viewSection(), site = S.site;
    $("secExtentBox").classList.toggle("hidden", !S.section.straight);
    document.querySelectorAll("#secExtentBox button").forEach((b) => b.classList.toggle("on", (b.dataset.ext === "full") === !isAB()));
    const near = Math.max(80, site.half * 0.12);
    const byId = {};
    site.layers.forEach((l) => (byId[l.id] = l));
    const project = (x, z) => {
      const p = projectOnSection(x, z, sec);
      const bad = sec.straight && (p.t <= 0 || p.t >= p.len); // まっすぐの時は、はしより外は入れない
      return bad ? { d: p.d, off: Infinity } : p;
    };
    const bores = [];
    for (const b of S.bores) {
      const p = project(b.x, b.z);
      if (p.off > near || isNaN(b.elev)) continue;
      bores.push({ id: b.id, d: p.d, off: p.off, elev: boreTop(b), depth: b.depth, name: nickOf(b.id) || b.name, sample: b.sample, hidden: S.hiddenBores.has(b.id), mark: S.boreMarks[b.id] || null,
        // ボーリングは「わかっている事実」なので、地層をかくしている時も本当の色で
        segs: b.segs.map((s) => ({ from: s.from, to: s.to, color: segColor(s), name: segName(s), pat: patOf(s) })) });
    }
    // 近すぎる柱が重なって読めないので、代表（線に近く・深いもの）を選ぶ。最大12本
    const gap = Math.max(40, sec.length / 30);
    const picked = [];
    // 点数：線に近いほど・深く掘っているほど良い（かくしている柱は必ず残す）
    // えらんで断面を作った柱（A・B・C…）は、かならず入れる
    const chosen = new Set((S.section.pts || []).map((p) => p.boreId).filter(Boolean));
    const onlyChosen = chosen.size >= 2 && !S.secShowOthers; // はじめは、えらんだ柱状図だけ
    const score = (b) => (chosen.has(b.id) ? -1e10 : 0) + (S.hiddenBores.has(b.id) ? -1e9 : 0) + (b.mark ? -1e8 : 0) + b.off / near - b.depth / 30;
    for (const b of bores.slice().sort((a, b) => score(a) - score(b))) {
      if (onlyChosen && !chosen.has(b.id)) continue;
      if (chosen.has(b.id)) { picked.push(Object.assign(b, { chosen: true })); continue; }
      if (picked.length >= 12) break;
      if (!picked.some((p) => Math.abs(p.d - b.d) < gap)) picked.push(b);
    }
    $("secOnlyChosenBox").classList.toggle("hidden", chosen.size < 2);
    $("secOnlyChosen").checked = !!S.secShowOthers;
    bores.length = 0;
    bores.push(...picked.sort((a, b) => a.d - b.d));
    S.sectionBores = bores;
    buildBoreChips();
    const landmarks = [];
    if (S.autoMarksOn) for (const m of visibleAutoMarks()) {
      const p = project(m.x, m.z);
      if (p.off <= near * 0.6) landmarks.push({ d: p.d, g: groundAt(m.x, m.z), name: m.name, icon: m.icon });
    }
    for (const lm of site.landmarks || []) {
      const l = S.frame.toLocal(lm.lat, lm.lon), p = project(l.x, l.z);
      if (p.off > near) continue;
      landmarks.push({ d: p.d, g: groundAt(l.x, l.z), name: lm.name, icon: lm.icon });
    }
    const dirName = (ux, uz) => {
      const ang = (Math.atan2(ux, -uz) * 180) / Math.PI; // 北=0, 東=90
      const names = ["北", "北東", "東", "南東", "南", "南西", "西", "北西"];
      return names[((Math.round(ang / 45) % 8) + 8) % 8];
    };
    const data = {
      samples: sec.samples, length: sec.length, base: S.model.base, bores, landmarks,
      layers: site.layers.map((l, i) => Object.assign({}, l, { color: strataColor(i), pat: layerPatOf(i) })),
      ends: [dirName(-sec.segs[0].ux, -sec.segs[0].uz) + "（A側）",
        dirName(sec.segs[sec.segs.length - 1].ux, sec.segs[sec.segs.length - 1].uz) + "（" + LETTERS[sec.pts.length - 1] + "側）"],
      vertices: sec.pts.map((p, i) => ({ d: projectOnSection(p.x, p.z, sec).d, label: LETTERS[i] })),
      rivers: riverCrossings(sec),
      yato: yatoCrossings(sec),
      surfIdx: S.model.surfIdx,
    };
    buildSecLegend();
    document.body.classList.add("sheet-open");
    $("sectionSheet").classList.remove("hidden");
    if (!secView) {
      secView = new C.SectionView($("secCanvas"), {
        site: S.site,
        onBore: (id) => showBore(id), // 断面図の柱をさわると、くわしい柱状図
        onLayer: (li, x, z) => showLayerInfo(li, x, z), // 断面図の地層をさわると、何の土かの説明
        onVolcano: (v) => volcanoBox(v),
        onStageText: (st) => {
          const el = $("secStageText");
          if (!st) { el.classList.add("hidden"); return; }
          const html = (st.age ? '<div class="st-age">⏳ ' + esc(st.age) + "</div>" : "") + '<div class="st-text">' + esc(st.text) + '</div><div class="st-note">※ボーリング資料から推定した、おおまかな順番です。年代は横浜のあたりの目安</div>';
          if (el.dataset.k !== st.text) { el.innerHTML = html; el.dataset.k = st.text; }
          el.classList.remove("hidden");
        },
        onLayout: (L) => {
          // たてがはみ出しているときだけ「上下」のスライダーを出す
          if (secView._vclip !== L.vclip) { secView._vclip = L.vclip; $("secVPanBox").classList.toggle("hidden", !L.vclip); }
        },
        onYear: (txt) => { const el = $("secYear"); if (el && el.textContent !== "⏳ " + txt) el.textContent = "⏳ " + txt; },
        onChange: (strokes) => {
          const all = store.get(key("sections"), {});
          all[sectionKey()] = strokes;
          store.set(key("sections"), all);
        },
      });
      buildPens();
      S.applySecVe();
    }
    secView.reversed = S.sectionFlip;
    secView.showBores = $("secShowBores").checked;
    secView.showModel = $("secShowModel").checked && !S.hideStrata;
    secView.connect = $("secConnect").checked;
    secView.showNames = $("secNames").checked;
    secView.vshift = 0; secView.vpan = 0; $("secVPan").value = 0;
    $("secInfo").textContent = "（" + sec.pts.map((p, i) => LETTERS[i]).join("→") + "・長さ約" + Math.round(sec.length) + "m）";
    const saved = store.get(key("sections"), {})[sectionKey()] || [];
    secView.stage = 0;
    $("secStage").classList.remove("on"); $("secStagePrev").classList.add("hidden"); $("secStageNext").classList.add("hidden");
    $("secTimeline").classList.add("hidden"); if (S.stageLayout) S.stageLayout(false);
    loadMemo();
    secView.pan = 0.5; $("secPan").value = 500;
    requestAnimationFrame(() => { secView.setData(data, saved); if (S.applySecZoom) S.applySecZoom(); });
    updateViewOffset();
  }
  /** 考えメモの保存（断面ごと・この端末） */
  function saveMemo() {
    if (!S.section) return;
    const all = store.get(key("memos"), {});
    all[sectionKey()] = { name: $("memoName").value, predict: $("memoPredict").value, result: $("memoResult").value };
    store.set(key("memos"), all);
    store.set("chisou3d:author", $("memoName").value);
  }
  function loadMemo() {
    const m = store.get(key("memos"), {})[sectionKey()] || {};
    $("memoName").value = m.name || store.get("chisou3d:author", "");
    $("memoPredict").value = m.predict || "";
    $("memoResult").value = m.result || "";
  }
  /** 断面図の画像（考えメモつき）を保存 */
  function saveSectionImage() {
    const src = $("secCanvas");
    const memo = [["予想とその理由", $("memoPredict").value], ["答え合わせで分かったこと", $("memoResult").value]].filter((x) => x[1].trim());
    const W = src.width, pad = 20 * (window.devicePixelRatio || 1), fs = 16 * (window.devicePixelRatio || 1);
    const wrap = (t, n) => { const out = []; for (const para of t.split("\n")) { for (let i = 0; i < para.length; i += n) out.push(para.slice(i, i + n)); if (!para.length) out.push(""); } return out; };
    const perLine = Math.max(20, Math.floor((W - pad * 2) / fs));
    const lines = [];
    const head = "断面図（" + S.site.title + "）　" + new Date().toLocaleDateString("ja-JP") + ($("memoName").value ? "　" + $("memoName").value : "");
    for (const [h, t] of memo) { lines.push(["b", "■ " + h]); for (const l of wrap(t, perLine)) lines.push(["n", l]); }
    const H = src.height + pad * 2 + fs * 1.6 + lines.length * fs * 1.5 + (lines.length ? pad : 0);
    const cv = document.createElement("canvas");
    cv.width = W; cv.height = Math.ceil(H);
    const g = cv.getContext("2d"), font = '"BIZ UDPGothic","Hiragino Kaku Gothic ProN","Meiryo",sans-serif';
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, cv.height);
    g.fillStyle = "#1f2a33"; g.font = "bold " + fs + "px " + font; g.fillText(head, pad, pad + fs);
    g.drawImage(src, 0, pad + fs * 1.6);
    let y = pad + fs * 1.6 + src.height + pad;
    for (const [k, l] of lines) { g.font = (k === "b" ? "bold " : "") + fs + "px " + font; g.fillText(l, pad, y + fs); y += fs * 1.5; }
    download("断面図-" + stamp() + ".png", cv.toDataURL("image/png"));
  }
  function closeSectionSheet() {
    volcanoBox(null); // 火山の小窓も閉じる
    document.body.classList.remove("sheet-open", "sheet-full");
    $("secFull").textContent = "⛶ 全画面";
    $("sectionSheet").classList.add("hidden");
    updateViewOffset();
  }
  /** 断面図の凡例（色と層の名前） */
  function buildSecLegend() {
    const layersHtml = S.site.layers.map((l, i) =>
      S.visLayers.includes(i) ? '<span><i style="background:' + l.color + '"></i>' + originTag(l) + esc(l.short || l.name) + "</span>" : "").join("");
    const grainHtml = ["gravel", "sand", "mud", "ash", "fill"].map((g) => '<span title="' + esc(C.GRAINS[g].desc) + '"><i style="background:' + grainColor(g) + '"></i>' + C.GRAINS[g].name + "</span>").join("");
    const patHtml = S.pattern ? "　<b>柄（まじっている物）：</b>" + ["dots", "circ", "dash", "vee"].map((id) => "<span>" + patSwatch("#dfe3e0", { id }).replace('width="22" height="22"', 'width="18" height="18"') + esc(C.Pattern.NAMES[id]) + "</span>").join("") : "";
    const custHtml = S.colorBy === "custom" ? groupsCfg().g.map((g) => '<span title="' + esc(g.d || "") + '"><i style="background:' + g.c + '"></i>' + esc(g.n) + "</span>").join("") : "";
    $("secLegend").innerHTML = (S.colorBy === "grain" ? "<b>柱の色（つぶ）：</b>" + grainHtml + "　<b>模型の地層：</b>" : S.colorBy === "custom" ? "<b>柱の色（仲間）：</b>" + custHtml + "　<b>模型の地層：</b>" : "<b>地層の色：</b>") + layersHtml + patHtml +
      '<span class="hint">💧水のはたらき　🌋火山のはたらき　👷人がつくった</span>';
  }
  /** 断面にのっているボーリングを、1本ずつ「見せる／かくす」 */
  function buildBoreChips() {
    const box = $("secBores");
    box.innerHTML = "";
    const bores = S.sectionBores || [];
    if (!bores.length) {
      box.innerHTML = '<span class="hint">この線の近くにボーリングがありません。旗をタップして線を通すと表示されます。</span>';
      return;
    }
    for (const b of bores) {
      const lab = document.createElement("label");
      lab.className = "chip" + (b.hidden ? " off" : "");
      if (b.mark) { lab.style.borderColor = b.mark; lab.style.boxShadow = "inset 4px 0 0 " + b.mark; }
      lab.innerHTML = '<input type="checkbox"' + (b.hidden ? "" : " checked") + "> " + esc(shortName(b.name));
      lab.title = b.name;
      lab.dataset.tip = "チェックを外すと、この柱の中身をかくして「？」にします（予想するとき用）";
      lab.querySelector("input").onchange = (e) => setBoreHidden([b.id], !e.target.checked);
      box.appendChild(lab);
    }
    if (bores.length >= 3) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "真ん中をかくす";
      btn.dataset.tip = "両はしの2本だけを見せて、あいだのボーリングを「？」にします。両はしの柱を手がかりに、真ん中の地層を予想しよう";
      btn.onclick = () => { setBoreHidden(bores.map((x) => x.id), false, true); setBoreHidden(bores.slice(1, -1).map((x) => x.id), true); };
      box.appendChild(btn);
    }
  }
  function setBoreHidden(ids, hidden, quiet) {
    for (const id of ids) hidden ? S.hiddenBores.add(id) : S.hiddenBores.delete(id);
    if (quiet) return;
    buildBores();
    if (S.section && secView) {
      for (const b of S.sectionBores) b.hidden = S.hiddenBores.has(b.id);
      buildBoreChips();
      secView.draw();
    }
  }

  function buildPens() {
    const box = $("penBox");
    box.innerHTML = "";
    const pens = [{ color: "#222222", name: "黒" }].concat(S.site.layers.map((l) => ({ color: l.color, name: l.short || l.name })));
    // はじめはペンなし（かかない）。ペンをおすと かける。同じペンをもう一度おすと やめる
    const none = document.createElement("button");
    none.className = "pen none active";
    none.textContent = "✋";
    none.dataset.tip = "かかない（ペンをしまう）";
    const setPen = (btn, color) => {
      box.querySelectorAll(".pen").forEach((x) => x.classList.remove("active"));
      btn.classList.add("active");
      secView.pen = color;
      $("secCanvas").classList.toggle("drawing", !!color);
    };
    none.onclick = () => setPen(none, null);
    box.appendChild(none);
    pens.forEach((p) => {
      const b = document.createElement("button");
      b.className = "pen";
      b.style.background = p.color;
      b.dataset.tip = p.name + "のペン（もう一度おすと、やめる）";
      b.onclick = () => (secView.pen === p.color && b.classList.contains("active") ? setPen(none, null) : setPen(b, p.color));
      box.appendChild(b);
    });
    setPen(none, null);
  }

  // ---------- 層をタップ：何の土かの説明 ----------
  /** その層になった資料の土の名前（近くの柱を優先）：[{soil, share}] */
  function soilsOfLayer(li, x, z, R) {
    const id = S.site.layers[li].id, t = {};
    let tot = 0;
    for (const b of S.allBores || S.bores) {
      if (b.sample || (R && Math.hypot(b.x - x, b.z - z) > R)) continue;
      for (const sg of b.segs) if (sg.layer === id) { const k = sg.soil || "（名前なし）", d = sg.to - sg.from; t[k] = (t[k] || 0) + d; tot += d; }
    }
    return { tot, list: Object.entries(t).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([soil, v]) => ({ soil, share: v / tot })) };
  }
  function showLayerInfo(li, x, z) {
    const l = S.site.layers[li], o = C.ORIGINS[l.origin];
    if (S.hideStrata) return openDetail('<h3>？ 予想中の地層</h3><p>いまは「地下の地層をかくす」になっているので、何の層かはひみつです。柱状図を手がかりに予想してみよう。</p>');
    const lp = layerPatOf(li);
    let html = '<h3 class="layerhead"><span class="bigsw">' + patSwatch(l.color, lp) + "</span>" + (o ? o.icon : "") + esc(l.name) + "</h3>";
    html += "<p>" + esc(l.desc || "") + "</p>";
    if (o) html += '<p class="hint">' + o.icon + " " + esc(o.name) + "でできた層</p>";
    if (lp) html += '<div class="patinfo"><span class="bigsw">' + patSwatch("#dfe3e0", lp) + "</span><div><b>柄の意味：" + esc(C.Pattern.NAMES[lp.id]) + "</b><br>この層の資料のうち、約" + Math.round(lp.share * 100) + "%に" + esc(C.Pattern.NAMES[lp.id].replace("がまじる", "")) + "がまじっていたので、柄をつけています" + (lp.weak ? "（少しまじる所が多いので、まばらな柄）" : "") + "。</div></div>";
    // 近くの柱での土の名前（なければ、模型全体から）
    const R = Math.max(250, S.site.half * 0.25);
    let near = soilsOfLayer(li, x, z, R), where = "この近く（半径" + Math.round(R) + "m）の柱では";
    if (near.tot < 0.5) { near = soilsOfLayer(li); where = "模型ぜんたいの柱では"; }
    if (near.list.length) {
      html += "<p><b>" + where + "、こんな土でした：</b></p><ul class=\"soillist\">" + near.list.map((r) => {
        const sp = C.Pattern.ofSoil(r.soil, l.id);
        return "<li>" + patSwatch(l.color, S.pattern ? sp : null) + " " + esc(r.soil) + ' <span class="hint">' + Math.round(r.share * 100) + "%</span></li>";
      }).join("") + "</ul>";
    } else html += '<p class="hint">この層の資料は、まだありません（まわりから推定した層です）。</p>';
    html += '<p class="hint">※ 模型の地層は、ボーリングの柱から推定したものです。本当の土は、近くの柱をタップして確かめよう。</p>';
    openDetail(html);
  }
  S.showLayerInfo = showLayerInfo;

  // ---------- ボーリング資料の表示 ----------
  /** 層の厚さの表し方（10cmより うすいときは cm まで） */
  function fmtThick(t) { return t < 0.095 ? Math.round(t * 100) + "cm" : (Math.round(t * 10) / 10).toFixed(1) + "m"; }
  /** 厚さをはかるまとまり：地層の種類で見ているときは1区間ずつ、仲間分けのときは となり合う同じ仲間をまとめる */
  function thickRuns(b) {
    const out = [];
    for (const sg of b.segs) {
      const nm = S.colorBy === "layer" ? null : segName(sg), last = out[out.length - 1];
      if (nm && last && last.name === nm && Math.abs(last.to - sg.from) < 0.01) { last.to = sg.to; last.segs.push(sg); }
      else out.push({ name: nm, from: sg.from, to: sg.to, segs: [sg] });
    }
    return out;
  }
  /** ストローで立体柱状図をつくるための長さ（例：5m を 1cm） */
  function strawTable() {
    const sc = S.strawScale || 5;
    return '<div class="toggle thickrow strawrow"><label><input type="checkbox" id="dStraw"' + (S.straw ? " checked" : "") + "> ✂️ ストローで作る長さを柱の横に出す</label>" +
      '<select id="dStrawScale" title="ストローの縮尺">' + [1, 2, 5, 10].map((v) => '<option value="' + v + '"' + (v === sc ? " selected" : "") + ">" + v + "mを1cm</option>").join("") + "</select></div>";
  }
  /** 柱状図の絵（SVG）：くわしい柱状図の画面と、A4のPDFで同じものを使う */
  /** 🎨 柱の色を変える（つぶの大きさ／先生の仲間分け）。ストローの色に合わせると、子どもが切りやすい */
  function openColorDialog() {
    let dlg = $("colorDialog");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.id = "colorDialog"; dlg.className = "wide"; document.body.appendChild(dlg); }
    if (S.colorBy === "layer") { alert("「地層の種類で」の色は、3Dの模型の地層と同じ色なので変えられません。\n柱の色分けを「つぶの大きさで」か「先生の仲間分けで」にしてから、もう一度おしてください。"); return; }
    const custom = S.colorBy === "custom";
    const cfg = custom ? JSON.parse(JSON.stringify(groupsCfg())) : null;
    const useMy = () => !!store.get("chisou3d:useMyColors", false);
    const mine = store.get("chisou3d:grainColors", {});
    const items = custom ? cfg.g.map((g, i) => ({ k: i, n: g.n, c: g.c })) : ["ash", "fill", "mud", "sand", "gravel"].map((k) => ({ k, n: C.GRAINS[k].name, c: mine[k] || C.GRAINS[k].color, def: C.GRAINS[k].color }));
    const refresh = () => { S.grainColorsShared = null; buildBores(); buildLegend(); if (S.section) openSectionSheet(); if ($("detail").dataset.bore) showBore($("detail").dataset.bore); };
    const draw = () => {
      dlg.innerHTML = '<form method="dialog"><h3>🎨 柱の色を変える（' + (custom ? "先生の仲間分け" : "つぶの大きさ") + "）</h3>" +
        '<p class="hint">ストローの色に合わせておくと、子どもが柱状図を見て、同じ色のストローを切れます。柱・ストローの線・名前の前の四角・凡例・印刷が、この色になります。</p>' +
        (custom ? "" : '<div class="seg onlyseg colmode"><button type="button" id="colUseOrig" class="' + (useMy() ? "" : "on") + '">もとの色を使う</button><button type="button" id="colUseMy" class="' + (useMy() ? "on" : "") + '">先生が決めた色を使う</button></div>' +
          '<p class="hint">' + (useMy() ? "今は「先生が決めた色」です。" : "今は「もとの色」です。下で色をえらぶと「先生が決めた色」になります。") + "決めた色は、もとの色にもどしても消えずに残ります。</p>") +
        items.map((it, i) => '<div class="colrow"><span class="colname"><span class="sw" style="background:' + it.c + '"></span>' + esc(it.n) + "</span><span class=\"colpal\">" +
          STRAW_COLORS.map((p) => '<button type="button" class="pal' + (p.c.toLowerCase() === String(it.c).toLowerCase() ? " on" : "") + '" data-i="' + i + '" data-c="' + p.c + '" title="' + p.n + '" style="background:' + p.c + '"></button>').join("") +
          (it.def ? '<button type="button" class="paldef" data-i="' + i + '" data-c="' + it.def + '" title="もとの色">もと</button>' : "") + "</span></div>").join("") +
        '<div class="btnrow end"><button type="button" id="colReset">決めた色を消す</button><button value="cancel">閉じる</button></div></form>';
      dlg.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => { items[+b.dataset.i].c = b.dataset.c; if (!custom) store.set("chisou3d:useMyColors", true); save(); draw(); }));
      if (!custom) {
        dlg.querySelector("#colUseOrig").onclick = () => { store.set("chisou3d:useMyColors", false); refresh(); draw(); };
        dlg.querySelector("#colUseMy").onclick = () => { store.set("chisou3d:useMyColors", true); refresh(); draw(); };
      }
      dlg.querySelector("#colReset").onclick = () => { if (!confirm("先生が決めた色を消して、全部もとの色にしますか？（ただ もとの色を使いたいだけなら、上の「もとの色を使う」を押してください。決めた色が残ります）")) return; if (custom) { const d = DEFAULT_GROUPS.g; items.forEach((it) => { const g = d.find((x) => x.n === it.n); if (g) it.c = g.c; }); save(); } else { items.forEach((it) => (it.c = it.def)); save(); store.set("chisou3d:useMyColors", false); refresh(); } draw(); };
    };
    const save = () => {
      if (custom) { items.forEach((it) => (cfg.g[it.k].c = it.c)); cfg.v = 2; store.set("chisou3d:groups", cfg); S.groupsShared = null; }
      else { const ov = {}; items.forEach((it) => { if (it.c !== it.def) ov[it.k] = it.c; }); store.set("chisou3d:grainColors", ov); }
      refresh();
    };
    draw();
    if (!dlg.open) dlg.showModal();
  }
  function boreColumnSvg(b) {
    const layers = S.site.layers;
    const byId = {};
    layers.forEach((l) => (byId[l.id] = l));
    const SW = S.straw ? 54 : 0, W = 320 + SW + (S.lang === "en" ? 90 : 0), colX = 70, colW = 56, nameX = colX + colW + 8 + SW; // ストローの長さは、柱のすぐ右の列に
    const depth = Math.max(b.depth, 1);
    const pxm = Math.min(22, Math.max(6, 330 / depth));
    const H = depth * pxm + 40;
    let svg = '<svg viewBox="0 0 ' + W + " " + H + '" width="100%" style="max-width:' + W + 'px" font-family="inherit">';
    const svgOpen = svg; svg = "";
    svg += '<text x="4" y="12" font-size="11" fill="#5a6873">深さ(m)</text><text x="' + nameX + '" y="12" font-size="11" fill="#5a6873">土の名前・N値</text>';
    const y0 = 22;
    let lastLabelY = -99;
    for (const s of b.segs) {
      const y1 = y0 + s.from * pxm, y2 = y0 + s.to * pxm;
      const L = s.layer ? byId[s.layer] : null;
      svg += '<rect x="' + colX + '" y="' + y1 + '" width="' + colW + '" height="' + Math.max(1, y2 - y1) + '" fill="' + segColor(s) + '" stroke="#333" stroke-width="0.8"/>';
      const sp = patOf(s);
      if (sp) for (const f of C.Pattern.svgFills(sp)) svg += '<rect x="' + colX + '" y="' + y1 + '" width="' + colW + '" height="' + Math.max(1, y2 - y1) + '" fill="' + f + '" stroke="#333" stroke-width="0.8"/>';
      svg += '<text x="' + (colX - 6) + '" y="' + (y2 + 4) + '" font-size="11" text-anchor="end" fill="#333">' + s.to.toFixed(1) + "</text>";
      const ly = Math.max((y1 + y2) / 2 + 4, lastLabelY + 13);
      lastLabelY = ly;
      const thinRun = S.showThick && thickRuns(b).find((r) => r.segs.includes(s) && (r.to - r.from) * pxm < 11 && r.segs[0] === s);
      const chip = S.colorBy !== "layer" && s.soil && segName(s) !== s.soil;
      if (chip) svg += '<rect x="' + nameX + '" y="' + (ly - 9.5) + '" width="10" height="10" rx="2" fill="' + segColor(s) + '" stroke="#333" stroke-width="0.8"/>';
      svg += '<text x="' + (nameX + (chip ? 13 : 0)) + '" y="' + ly + '" font-size="12" fill="#1f2a33">' + (chip ? '<tspan font-weight="bold">' + esc(segName(s)) + '</tspan><tspan font-size="10" fill="#5a6873">（' + esc(s.soil) + "）</tspan>" : esc(s.soil || (L ? L.short : ""))) + (s.n != null && s.n !== "" ? "（N=" + esc(s.n) + "）" : "") + (s.relabeled ? "＊" : "") + (thinRun ? '<tspan font-weight="bold" fill="#1f5f73"> 厚さ' + fmtThick(thinRun.to - thinRun.from) + "</tspan>" : "") + "</text>";
    }
    svg += '<text x="' + (colX - 6) + '" y="' + (y0 + 4) + '" font-size="11" text-anchor="end" fill="#333">0</text>';
    // 層の厚さ（m）：柱の中にかく。仲間分けのときは、となり合う同じ仲間をまとめた厚さ
    if (S.showThick) for (const r of thickRuns(b)) {
      const y1 = y0 + r.from * pxm, y2 = y0 + r.to * pxm, hpx = y2 - y1;
      if (hpx < 11) continue; // うすすぎて字が入らない層は、右の名前のあとに書く
      svg += '<text x="' + (colX + colW / 2) + '" y="' + ((y1 + y2) / 2 + 4) + '" font-size="11.5" font-weight="bold" text-anchor="middle" fill="#1f2a33" stroke="#fff" stroke-width="3" paint-order="stroke">' + fmtThick(r.to - r.from) + "</text>";
    }
    // ストローの長さ：柱のすぐ右の列に、層ごとに（その層の色の線と長さ）
    if (S.straw) {
      const sc = S.strawScale || 5, sx = colX + colW + 4;
      svg += '<text x="' + (sx + SW / 2) + '" y="12" font-size="10.5" text-anchor="middle" fill="#1f5f73" font-weight="bold">✂ストロー</text>';
      let lastY = -99;
      for (const r of thickRuns(b)) {
        const y1 = y0 + r.from * pxm, y2 = y0 + r.to * pxm, c = (r.to - r.from) / sc, mm = Math.round(c * 10);
        svg += '<line x1="' + (sx + 4) + '" y1="' + (y1 + 1.5) + '" x2="' + (sx + 4) + '" y2="' + Math.max(y1 + 1.5, y2 - 1.5) + '" stroke="' + segColor(r.segs[0]) + '" stroke-width="5" stroke-linecap="round"/>';
        const ly = Math.max((y1 + y2) / 2 + 4, lastY + 13); lastY = ly;
        svg += '<text x="' + (sx + 10) + '" y="' + ly + '" font-size="12" font-weight="bold" fill="#1f5f73">' + (mm < 1 ? "1mm未満" : (Math.round(c * 10) / 10).toFixed(1) + "cm") + "</text>";
      }
    }
    return { inner: svg, W, H, full: svgOpen + svg + "</svg>" };
  }
  function showBore(id) {
    const b = S.bores.find((x) => x.id === id);
    if (!b) return;
    const { full: svg } = boreColumnSvg(b);
    const elevTxt = isNaN(b.elev) ? "不明" : b.elev.toFixed(1) + "m";
    const demTxt = isNaN(b.demElev) ? "" : "（地図の標高 " + b.demElev.toFixed(1) + "m）";
    let markHtml;
    const cur = S.boreMarks[id] || "";
    markHtml = '<div class="markrow"><span class="mrlabel">⭐ お気に入り（色で目立たせる）</span>' +
      '<button type="button" data-mc=""' + (cur ? "" : ' class="on"') + '>なし</button>' +
      MARK_COLORS.map((m) => '<button type="button" class="sw' + (cur === m.c ? " on" : "") + '" data-mc="' + m.c + '" title="' + m.n + '" style="background:' + m.c + '"></button>').join("") +
      (Object.keys(S.boreMarks).length ? '<button type="button" id="dMarkClear" class="link">全部もどす</button>' : "") + "</div>";
    const nk = nickOf(id);
    const nkm = nk.match(NUM_SPLIT);
    let html = (nk ? '<div class="nick">' + (nkm ? '<span class="nicknum">' + esc(nkm[1]) + "</span>" + (nkm[2] ? " " + esc(nkm[2]) : "") : "🏷 " + esc(nk)) + "</div>" : "") + "<h3" + (nk ? ' class="sub"' : "") + ">" + esc(b.name) + "</h3>";
    const bph = borePhotoOf(id);
    // 名前のすぐ下に柱状図（子どもが名前と柱状図を1つの画面で見て、根拠にできるように）
    html += '<div class="elevtop">地面の標高：<b>' + elevTxt + "</b> " + (typeof b.elevation === "number" ? demTxt : "") + "</div>";
    if (b.sample) html += '<div class="warnbox">⚠ ' + esc(S.site.sample.note || "仮のデータです") + "</div>";
    html += '<div id="dColAnchor"></div>' + svg;
    if (b.segs.some((s) => s.relabeled)) html += '<p class="hint">＊古い地層より下にあるので、ローム層・沖積層ではなく、まわりの地層（大昔の火山灰などがまじった うすい層）として色をつけています。</p>';
    html += '<div class="jumprow"><button type="button" id="dJumpPhoto">📷 この場所の写真</button></div>';
    html += markHtml;
    html += '<div class="meta">掘った深さ：' + b.depth.toFixed(1) + "m（いちばん下の標高 " + (b.elev - b.depth).toFixed(1) + "m）" +
      (typeof b.elevation === "number" && !isNaN(b.demElev) && Math.abs(b.elev - b.demElev) >= 0.5
        ? "<br>資料と今の地図の差：" + "資料の方が " + Math.abs(b.elev - b.demElev).toFixed(1) + "m " + (b.elev > b.demElev ? "高い" : "低い") +
          (S.alignBores ? "（今は地面にそろえてかいています）" : "") : "") +
      (b.source ? "<br>出典：" + esc(b.source) : "") +
      (b.url ? '<br><a href="' + esc(b.url) + '" target="_blank" rel="noopener">元の資料を開く ↗</a>' : "") + "</div>";
    if (b.image) html += '<a href="' + esc(b.image) + '" target="_blank" rel="noopener"><img class="log-image" src="' + esc(b.image) + '" alt="柱状図の画像"></a>';
    if (!b.sample && b.source) {
      // なぜ調べたの？（ボーリング調査をする理由）
      const proj = (b.source.split("／")[1] || "").replace(/（[^）]*）$/, "");
      html += '<div class="why"><b>🔎 なぜ地面の下を調べたの？</b><br>' +
        (proj ? "「" + esc(proj) + "」のときに、" : "工事のときに、") +
        "建物や道路などを安全につくれるように、地面の下のようすを調べた記録です。</div>";
    }
    if (b.note && !b.sample) html += '<p class="meta">' + esc(b.note) + "</p>";
    // この場所の写真（説明のところ）：だれでもつけられる。この端末に残る。公開版に入れた写真は、だれの画面にも出る
    const canEdit = true;
    html += '<div class="borephotobox" id="dPhotoAnchor"><b>📷 この場所の写真</b>' +
      (bph ? '<figure class="borephoto"><img class="log-image" src="' + (bph.local ? bph.photo : esc(bph.photo)) + '" alt="この場所の写真"><figcaption>' + esc(bph.cap || "この柱状図の場所") + "</figcaption></figure>" : '<p class="hint">まだ写真はありません。どんな場所かが分かる写真をつけましょう。</p>') +
      (canEdit ? '<div class="actions photoact"><button type="button" id="dPhoto">📷 ' + (bph ? "写真をかえる" : "この場所の写真をつける") + "</button>" + (bph && bph.local ? '<button type="button" id="dPhotoDel">写真を消す</button>' : "") + "</div>" +
        (bph && bph.local ? '<div class="photocap"><input id="dPhotoCap" type="text" maxlength="60" placeholder="写真の説明（例：校庭のはしっこ）" value="' + esc(bph.cap || "") + '"><button type="button" id="dPhotoCapSave">説明を保存</button></div>' : "") +
        (S.kid ? '<p class="hint">つけた写真は、この端末の中だけに残ります。</p>' : "") : "") + "</div>";

    const inSel = (S.boreSel || S.onlySel || new Set()).has(id), nSel = (S.boreSel || S.onlySel || new Set()).size;
    const curNum = numOf(nk), manNum = numManual()[id], autoOn = !!store.get("chisou3d:autoNum", false);
    const numSel = '<label class="numpick">🔢 番号 <select id="dNum">' + (autoOn ? '<option value="auto"' + (manNum == null ? " selected" : "") + ">自動（学校から近い順）</option>" : "") +
      '<option value="0"' + ((manNum === 0 || (!autoOn && !curNum)) ? " selected" : "") + ">なし</option>" +
      Array.from({ length: 50 }, (_, i) => '<option value="' + (i + 1) + '"' + (curNum === i + 1 && (manNum != null || !autoOn) ? " selected" : "") + ">" + circled(i + 1) + "</option>").join("") + "</select></label>";
    html = html.replace("</h3>", "</h3>" + (S.teacher && !S.kid ? '<div class="nickrow"><button type="button" id="dNick" class="mini">🏷 ' + (nk ? "名前を変える" : "名前をつける") + "</button>" + numSel + "</div>" : "") + '<div class="selrow"><button id="dSel" type="button" class="' + (inSel ? "on" : "") + '">' + (inSel ? "✅ えらんだ柱に入っています（押すと外す）" : "📍 えらんだ柱に入れる") + '</button><small>えらんだ柱：' + nSel + "本</small></div>");
    html += '<div class="actions"><button id="dCard">📝 記録カードをつくる</button><button id="dFocus">🎯 近づいて見る</button><button id="dSec">✂️ ここを通る断面</button>' +
      (S.teacher && !b.sample ? '<button id="dEdit">✏️ 編集</button>' : "") + "</div>" + strawTable();
    openDetail(html);
    $("detail").dataset.bore = id;
    $("dCard").onclick = () => makeRecordCard(b);
    $("dSel").onclick = () => { toggleOnlySel(id); showBore(id); };
    if ($("dNum")) $("dNum").onchange = () => {
      const v = $("dNum").value;
      setBoreNum(id, v === "auto" ? null : +v); showBore(id);
      flashHint(v === "auto" ? "🔢 番号を自動にもどしました" : v === "0" ? "🔢 この柱は番号なしにしました" : "🔢 この柱を " + circled(+v) + " にしました（同じ番号の柱があれば、入れかえました）");
    };
    if ($("dNick")) $("dNick").onclick = () => {
      const v = prompt("この柱状図につける名前（元の名前の上に出ます。空にすると消えます）\n例：学校の校庭・川のそば・A地点", nickOf(id));
      if (v == null) return;
      setNick(id, v); showBore(id); flashHint(v.trim() ? "🏷 名前をつけました" : "🏷 つけた名前を消しました");
    };
    document.querySelectorAll("#detailBody .markrow [data-mc]").forEach((btn) => (btn.onclick = () => { setBoreMark(id, btn.dataset.mc); showBore(id); }));
    if ($("dMarkClear")) $("dMarkClear").onclick = () => {
      if (!confirm("目立たせた柱を、全部もとの色にもどしますか？")) return;
      S.boreMarks = {}; store.set(key("boreMarks"), S.boreMarks); buildBores(); if (S.section) openSectionSheet(); showBore(id);
    };
    $("dFocus").onclick = () => focusOn(b.x, b.z, b.elev);
    $("dSec").onclick = () => {
      setMode("section");
      S.sectionPts = [{ x: b.x, z: b.z, boreId: b.id }];
      updatePickBar();
    };
    if ($("dEdit")) $("dEdit").onclick = () => openBoreDialog(b);
    if ($("dPhoto")) $("dPhoto").onclick = () => pickPhoto((photo) => {
      const all = store.get(key("borePhotos"), {}); all[id] = { photo, cap: (bph && bph.cap) || "" };
      store.set(key("borePhotos"), all);
      if (!store.get(key("borePhotos"), {})[id]) { alert("この端末の保存場所がいっぱいで、写真を保存できませんでした。使っていない写真やメモを消してから、もう一度ためしてください。"); return; }
      showBore(id);
      flashHint("📷 写真をつけました。下のらんに、子どもに見せる一言を書けます");
    });
    if ($("dPhotoCapSave")) $("dPhotoCapSave").onclick = () => {
      const all = store.get(key("borePhotos"), {}); if (!all[id]) return;
      all[id].cap = $("dPhotoCap").value.trim().slice(0, 60); store.set(key("borePhotos"), all); showBore(id); flashHint("📷 写真の説明を保存しました");
    };
    if ($("dPhotoDel")) $("dPhotoDel").onclick = () => { if (!confirm("この柱の写真を消しますか？")) return; const all = store.get(key("borePhotos"), {}); delete all[id]; store.set(key("borePhotos"), all); showBore(id); };
    const jump = (anchor) => { const a = $(anchor); if (a) a.scrollIntoView({ behavior: "smooth", block: "start" }); };
    $("dJumpPhoto").onclick = () => jump("dPhotoAnchor");
    if ($("dStraw")) $("dStraw").onchange = () => { S.straw = $("dStraw").checked; store.set("chisou3d:straw", S.straw); showBore(id); };
    if ($("dStrawScale")) $("dStrawScale").onchange = () => { S.strawScale = +$("dStrawScale").value; store.set("chisou3d:strawScale", S.strawScale); showBore(id); };
  }

  function openDetail(html) {
    $("detail").dataset.bore = "";
    $("detailBody").innerHTML = html;
    $("detail").classList.remove("hidden");
  }

  /** 記録カード（教科書p.93「学校の下の土地のようす」の形）を画像でつくる */
  function makeRecordCard(b) {
    const W = 900, H = 1200, cv = document.createElement("canvas");
    cv.width = W; cv.height = H;
    const g = cv.getContext("2d"), font = '"BIZ UDPGothic","Hiragino Kaku Gothic ProN","Meiryo",sans-serif';
    g.fillStyle = "#fffdf6"; g.fillRect(0, 0, W, H);
    g.strokeStyle = "#1f7a8c"; g.lineWidth = 6; g.strokeRect(12, 12, W - 24, H - 24);
    g.fillStyle = "#1f2a33"; g.font = "bold 40px " + font; g.fillText("地面の下のようす（柱状図）", 40, 80);
    g.font = "24px " + font;
    g.fillText("場所：" + withNick(b), 40, 125);
    g.fillText("地面の標高：約" + Math.round(b.elev) + "m　　掘った深さ：" + b.depth.toFixed(1) + "m", 40, 160);
    g.fillText("月　　日（　　）　名前・班：", 40, 200);
    g.strokeStyle = "#999"; g.lineWidth = 1; g.beginPath(); g.moveTo(420, 205); g.lineTo(W - 40, 205); g.stroke();
    // 柱
    const top = 260, bottom = 1010, colX = 170, colW = 140, pxm = (bottom - top) / Math.max(1, b.depth);
    g.font = "20px " + font;
    g.textAlign = "right";
    for (let d = 0; d <= b.depth + 0.01; d += b.depth > 20 ? 5 : b.depth > 8 ? 2 : 1) {
      const y = top + d * pxm;
      g.fillStyle = "#1f2a33"; g.fillText(d + "m", colX - 14, y + 7);
      g.strokeStyle = "#bbb"; g.beginPath(); g.moveTo(colX - 8, y); g.lineTo(colX, y); g.stroke();
    }
    g.textAlign = "left";
    let lastY = -99;
    for (const sg of b.segs) {
      const y1 = top + sg.from * pxm, y2 = top + sg.to * pxm;
      g.fillStyle = segColor(sg); g.fillRect(colX, y1, colW, Math.max(2, y2 - y1));
      g.strokeStyle = "#333"; g.lineWidth = 1.5; g.strokeRect(colX, y1, colW, Math.max(2, y2 - y1));
      const gr = S.colorBy === "custom" ? { name: groupOf(sg).n } : C.GRAINS[C.BoringXML.grainOf(sg.soil, sg.layer)];
      const ly = Math.max((y1 + y2) / 2 + 8, lastY + 26);
      lastY = ly;
      g.fillStyle = "#1f2a33"; g.font = "22px " + font;
      g.fillText(gr.name + "　（" + (sg.soil || "") + "）" + (S.showThick ? "　厚さ " + fmtThick(sg.to - sg.from) : ""), colX + colW + 20, ly);
    }
    g.fillStyle = "#1f2a33"; g.font = "bold 24px " + font;
    g.fillText("気づいたこと・考えたこと", 40, 1060);
    g.strokeStyle = "#bbb";
    for (let i = 0; i < 2; i++) { g.beginPath(); g.moveTo(40, 1100 + i * 34); g.lineTo(W - 40, 1100 + i * 34); g.stroke(); }
    g.font = "16px " + font; g.fillStyle = "#5a6873";
    g.fillText("出典：" + (b.source || ""), 40, H - 30, W - 80);
    download("記録カード_" + b.name.replace(/[\\/:*?"<>|]/g, "") + ".png", cv.toDataURL("image/png"));
  }

  function focusOn(x, z, elev) {
    const target = new THREE.Vector3(x, elev * S.ve, z);
    const off = camera.position.clone().sub(controls.target).setLength(450);
    controls.target.copy(target);
    camera.position.copy(target.clone().add(off));
  }

  // ---------- メモ ----------
  let noteTarget = null;
  let noteKind = "memo";
  const isMarkKind = (k) => k === "mark" || k === "home";
  function setNoteKind(k) {
    noteKind = k;
    $("noteKindRow").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.kind === k));
    const mark = isMarkKind(k), home = k === "home";
    $("noteTitle").textContent = home ? "🏠 自分の家の印をつける" : mark ? "📍 目印をつける" : "📝 気づきメモ";
    $("noteTextLabel").textContent = home ? "名前（なくてもよい）" : mark ? "目印の名前（例：〇〇公園のがけ、通学路の坂）" : "気づいたこと・考えたこと";
    $("noteText").rows = mark ? 1 : 4;
    $("noteText").placeholder = home ? "わたしの家" : mark ? "例：〇〇公園のがけ" : "例：向こうの丘にも同じ砂の層がある！";
    $("noteHomeHint").classList.toggle("hidden", !home);
    $("noteAuthor").parentElement.classList.toggle("hidden", mark);
    $("noteColors").classList.toggle("hidden", mark);
  }
  function openNoteDialog(p) {
    noteTarget = p;
    $("noteKindRow").onclick = (e) => { const b = e.target.closest("[data-kind]"); if (b) setNoteKind(b.dataset.kind); };
    setNoteKind(noteKind); // 先生も子どもも、気づきメモ・目印・自分の家をえらべる
    $("noteText").value = "";
    $("noteAuthor").value = store.get("chisou3d:author", "");
    $("notePhoto").value = ""; $("notePhotoPrev").innerHTML = "";
    $("notePhoto").dispatchEvent(new Event("change"));
    $("noteDialog").showModal();
    setTimeout(() => $("noteText").focus(), 50);
  }
  /** 目印の中身：名前・この場所の写真・気づきメモ（先生は、ここで写真をつけたり、メモを書いたりできる） */
  function showMark(nt) {
    const own = !nt.pub && S.notes.includes(nt); // この端末でつけた目印（先生も子どもも、自分のものは直せる）
    const home = nt.kind === "home";
    const photoSrc = nt.photo && (nt.pub ? (PHOTO_PATH.test(nt.photo) ? esc(nt.photo) : "") : (/^data:image\/(jpeg|png);/.test(nt.photo) ? nt.photo : ""));
    let html = "<h3>" + (home ? "🏠 自分の家" : "📍 目印") + '</h3><p class="markname' + (home ? " home" : "") + '">' + esc(nt.text) + "</p>" +
      (home ? '<p class="hint">この印は、この端末の中だけにあります。先生やほかの人には送られません。</p>' : "");
    html += photoSrc ? '<figure class="borephoto"><img class="log-image" src="' + photoSrc + '" alt="この場所の写真"><figcaption>📷 この場所の写真</figcaption></figure>' : "";
    if (own) html += '<div class="actions photoact"><button type="button" id="mPhoto">📷 ' + (photoSrc ? "写真をかえる" : "この場所の写真をつける") + "</button>" + (photoSrc ? '<button type="button" id="mPhotoDel">写真を消す</button>' : "") + "</div>";
    html += "<h4>📝 気づきメモ</h4>";
    if (own) html += '<textarea id="mMemo" rows="3" placeholder="例：坂の上と下で、見える土の色がちがう">' + esc(nt.memo || "") + '</textarea><div class="actions"><button type="button" id="mMemoSave" class="primary">メモを保存</button></div>';
    else html += nt.memo ? '<p class="markmemo">' + esc(nt.memo) + "</p>" : '<p class="hint">（まだメモはありません）</p>';
    if (own) html += '<div class="actions"><button id="nDel" class="danger">' + (home ? "この印を消す" : "この目印を消す") + "</button></div>";
    openDetail(html);
    if (!own) return;
    const save = () => { store.set(key("notes"), S.notes); buildNotes(); };
    $("mPhoto").onclick = () => pickPhoto((photo) => {
      nt.photo = photo; save();
      if (!JSON.stringify(store.get(key("notes"), [])).includes(photo.slice(-40))) { delete nt.photo; alert("この端末の保存場所がいっぱいで、写真を保存できませんでした。使っていない写真やメモを消してから、もう一度ためしてください。"); }
      showMark(nt);
    });
    if ($("mPhotoDel")) $("mPhotoDel").onclick = () => { if (confirm("この目印の写真を消しますか？")) { delete nt.photo; save(); showMark(nt); } };
    $("mMemoSave").onclick = () => { nt.memo = $("mMemo").value.trim().slice(0, 300); save(); flashHint("📝 目印のメモを保存しました"); };
    $("nDel").onclick = () => {
      if (!confirm("この目印を消しますか？")) return;
      S.notes = S.notes.filter((n) => n.id !== nt.id); save();
      $("detail").classList.add("hidden");
    };
  }
  function showNote(id) {
    const nt = findNote(id);
    if (!nt) return;
    if (isMarkKind(nt.kind)) return showMark(nt);
    if (nt.pub) {
      openDetail("<h3>📷 先生の写真メモ" + '</h3><p style="font-size:17px;white-space:pre-wrap;background:' + (nt.kind === "mark" ? "#fff" : esc(nt.color || "#ffd54f")) + ';padding:10px;border-radius:8px' + (nt.kind === "mark" ? ";border:2px solid #b3261e;font-weight:bold" : "") + '">' + esc(nt.text) + "</p>" +
        (nt.photo && PHOTO_PATH.test(nt.photo) ? '<a href="' + esc(nt.photo) + '" target="_blank" rel="noopener"><img class="log-image" src="' + esc(nt.photo) + '" alt="写真"></a>' : "") +
        '<div class="meta">' + (nt.author ? esc(nt.author) : "") + "</div>");
      return;
    }
    openDetail("<h3>" + (nt.kind === "mark" ? "📍 目印" : "📝 気づきメモ") + '</h3><p style="font-size:17px;white-space:pre-wrap;background:' + (nt.kind === "mark" ? "#fff;border:2px solid #b3261e;font-weight:bold" : esc(nt.color)) + ';padding:10px;border-radius:8px">' + esc(nt.text) + "</p>" +
      (nt.photo && /^data:image\/(jpeg|png);/.test(nt.photo) ? '<img class="log-image" src="' + nt.photo + '" alt="写真">' : "") +
      '<div class="meta">' + (nt.author ? esc(nt.author) + "　" : "") + esc(new Date(nt.time).toLocaleString("ja-JP")) + "</div>" +
      '<div class="actions"><button id="nDel" class="danger">' + (nt.kind === "mark" ? "この目印を消す" : "このメモを消す") + "</button></div>");
    $("nDel").onclick = () => {
      if (!confirm(nt.kind === "mark" ? "この目印を消しますか？" : "このメモを消しますか？")) return;
      S.notes = S.notes.filter((n) => n.id !== id);
      store.set(key("notes"), S.notes);
      buildNotes();
      $("detail").classList.add("hidden");
    };
  }
  /** 子どもに配る写真・目印・柱の写真を、1つのファイルにする（Claude に送ると公開版に入る） */
  function exportPubFile() {
      // 子どもに配る写真メモ：写真つきのメモ（と、その説明）だけをファイルにする → Claude に送ると公開版に入る
      const list = S.notes.filter((n) => n.kind !== "home" && (n.photo || n.kind === "mark")), bp = store.get(key("borePhotos"), {}), nb = Object.keys(bp).length;
      if (!list.length && !nb) { alert("写真つきのメモ・目印・柱の写真がありません。「📝 気づきメモ」で写真や目印をつけるか、柱状図の画面で「📷 この場所の写真をつける」をしてから押してください。"); return; }
      download("写真メモ-" + S.site.id + "-" + stamp() + ".json", JSON.stringify({ kind: "chisou3d-photo-notes", site: S.site.id, notes: list, borePhotos: bp }), "application/json");
      flashHint("📤 メモ・目印 " + list.length + " 件、柱の写真 " + nb + " 枚をファイルにしました。このファイルを Claude に送ってください");
    }
  /** 目印の一覧（先生モード「📍 目印を作る」） */
  function showMarkList() {
    const list = pubNotes().filter((n) => n.kind === "mark").concat(S.notes.filter((n) => n.kind === "mark"));
    let html = "<h3>📍 目印の一覧</h3>";
    html += list.length ? '<ul class="notes-list">' + list.map((n) => '<li style="border-left-color:#b3261e">📍 ' + esc(n.text) + (n.photo ? " 📷" : "") + (n.memo ? " 📝" : "") +
      (n.pub ? "<br><small>公開版に入っています</small>" : "") + '<button data-go="' + esc(n.id) + '">開く</button></li>').join("") + "</ul>"
      : '<p class="meta">まだ目印はありません。「＋ 目印を置く」を押して、模型の上をタップしてください。</p>';
    html += '<div class="actions"><button type="button" id="mlAdd" class="primary">＋ 目印を置く</button><button type="button" id="mlPub">📤 写真・目印を子どもに配る</button></div>' +
      '<p class="hint">目印の名前・場所・気づきメモは、子どもに配るリンクにそのまま入ります。写真は「📤 写真・目印を子どもに配る」でファイルにして、管理している先生（Claude）に送ると、子どもの画面にも出ます。</p>';
    openDetail(html);
    $("detailBody").querySelectorAll("[data-go]").forEach((btn) => (btn.onclick = () => { const n = findNote(btn.dataset.go); if (n) { focusOn(n.x, n.z, groundAt(n.x, n.z)); showMark(n); } }));
    $("mlAdd").onclick = startMarkPlace;
    $("mlPub").onclick = exportPubFile;
  }
  /** 目印を置く：気づきメモのモードで、はじめから「📍 目印」をえらんでおく */
  function startMarkPlace() {
    noteKind = "mark";
    S.placeMark = true;
    setMode("note");
    $("detail").classList.add("hidden");
    setHint("📍 目印を置きたい場所を、模型の上でタップしてください");
  }
  function showNotesList() {
    let html = "<h3>📝 みんなの気づきメモ</h3>";
    if (!S.notes.length) html += '<p class="meta">まだメモはありません。下の「📝 メモ・目印」を選んで、地図をタップすると置けます。</p>';
    html += '<ul class="notes-list">' + S.notes.map((n) =>
      '<li style="border-left-color:' + (n.kind === "home" ? "#1f4f99" : n.kind === "mark" ? "#b3261e" : esc(n.color)) + '">' + (n.kind === "home" ? "🏠 " : n.kind === "mark" ? "📍 " : "") + esc(n.text) + (n.photo ? " 📷" : "") + "<br><small>" + esc(n.author || "") + '</small><button data-go="' + n.id + '">見る</button></li>').join("") + "</ul>";
    const pub = pubNotes();
    if (pub.length) html += '<h4>📷 先生が配った写真メモ（' + pub.length + '）</h4><ul class="notes-list">' + pub.map((n) =>
      '<li style="border-left-color:' + esc(n.color || "#1f7a8c") + '">📷 ' + esc(n.text) + '<button data-go="' + n.id + '">見る</button></li>').join("") + "</ul>";
    html += '<div class="actions"><button id="nExport">メモを書き出す</button><button id="nImport">メモを読み込む</button></div>' +
      '<p class="hint">書き出したメモを先生の端末で読み込むと、クラス全員のメモを1つの模型に集められます。</p>' +
      (S.teacher ? '<div class="actions"><button id="nPub" class="primary">📤 写真・目印を子どもに配る（ファイルにする）</button></div>' +
        '<p class="hint">写真つきのメモ・目印・柱状図につけた写真を1つのファイルにします。そのファイルを Claude に送ると、公開版に入り、<b>どの端末・子どもに配るリンクでも</b>同じ場所に写真メモが出ます。子どもの顔・名札・表札などが写っていない写真にしてください。</p>' : "");
    openDetail(html);
    $("detailBody").querySelectorAll("[data-go]").forEach((btn) => (btn.onclick = () => {
      const n = findNote(btn.dataset.go);
      if (n) { focusOn(n.x, n.z, groundAt(n.x, n.z)); showNote(n.id); }
    }));
    $("nExport").onclick = () => openIO("export-notes");
    if ($("nPub")) $("nPub").onclick = exportPubFile;
    $("nImport").onclick = () => openIO("import");
  }

  // ---------- ボーリング入力（先生用） ----------
  let editing = null;
  function openBoreDialog(b, ll) {
    if (b && b.sample) { flashHint("仮データは編集できません"); return; }
    editing = b ? b.id : null;
    const src = b || { name: "", lat: ll.lat, lon: ll.lon, logs: [] };
    $("bName").value = src.name || "";
    $("bElev").value = typeof src.elevation === "number" ? src.elevation : "";
    const loc = S.frame.toLocal(src.lat, src.lon);
    $("bElev").placeholder = "空欄＝地図から（" + groundAt(loc.x, loc.z).toFixed(1) + "m）";
    $("bLat").value = Number(src.lat).toFixed(6);
    $("bLon").value = Number(src.lon).toFixed(6);
    $("bSource").value = src.source || "";
    $("bUrl").value = src.url || "";
    $("bImage").value = src.image || "";
    const tb = $("bLogs").querySelector("tbody");
    tb.innerHTML = "";
    const logs = b ? b.segs.map((s) => ({ to: s.to, layer: s.layer, soil: s.soil, n: s.n })) : [];
    (logs.length ? logs : [{}, {}, {}]).forEach(addLogRow);
    $("bDelete").classList.toggle("hidden", !b);
    $("boreDialog").showModal();
  }
  function addLogRow(r) {
    r = r || {};
    const tr = document.createElement("tr");
    const opts = S.site.layers.map((l) => '<option value="' + l.id + '"' + (l.id === r.layer ? " selected" : "") + ">" + esc(l.short || l.name) + "</option>").join("");
    tr.innerHTML = '<td><input type="number" step="0.01" min="0" class="lTo" value="' + (r.to != null ? r.to : "") + '"></td>' +
      '<td><select class="lLayer">' + opts + "</select></td>" +
      '<td><input class="lSoil" value="' + esc(r.soil || "") + '"></td>' +
      '<td><input class="lN" value="' + esc(r.n != null ? r.n : "") + '"></td>' +
      '<td><button type="button" class="lDel" aria-label="行を消す">✕</button></td>';
    tr.querySelector(".lDel").onclick = () => tr.remove();
    $("bLogs").querySelector("tbody").appendChild(tr);
  }
  function saveBoreDialog() {
    const rows = Array.from($("bLogs").querySelectorAll("tbody tr")).map((tr) => ({
      to: parseFloat(tr.querySelector(".lTo").value),
      layer: tr.querySelector(".lLayer").value,
      soil: tr.querySelector(".lSoil").value.trim(),
      n: tr.querySelector(".lN").value.trim(),
    })).filter((r) => !isNaN(r.to) && r.to > 0).sort((a, b) => a.to - b.to);
    rows.forEach((r) => { if (r.n === "") delete r.n; else if (!isNaN(Number(r.n))) r.n = Number(r.n); });
    const elev = parseFloat($("bElev").value);
    const b = {
      id: editing || "bore-" + Date.now().toString(36),
      name: $("bName").value.trim() || "ボーリング",
      lat: parseFloat($("bLat").value), lon: parseFloat($("bLon").value),
      source: $("bSource").value.trim(), url: $("bUrl").value.trim(), image: $("bImage").value.trim(),
      logs: rows,
    };
    if (!isNaN(elev)) b.elevation = elev;
    for (const k of ["source", "url", "image"]) if (!b[k]) delete b[k];
    const list = customBores().filter((x) => x.id !== b.id);
    list.push(b);
    store.set(key("bores"), list);
    rebuildGeology(true);
    showBore(b.id);
  }
  function deleteBore() {
    if (!editing || !confirm("このボーリングを消しますか？")) return;
    const list = customBores().filter((x) => x.id !== editing);
    list.push({ id: editing, deleted: true });
    store.set(key("bores"), list);
    $("boreDialog").close();
    $("detail").classList.add("hidden");
    rebuildGeology(true);
  }

  /** XMLを読み込んだ結果：本数・場所・層の当てはめを確認できる一覧 */
  function showImportResult(res) {
    const byId = {};
    S.site.layers.forEach((l) => (byId[l.id] = l));
    let html = "<h3>📄 柱状図XMLの読み込み</h3>";
    html += '<p class="meta">読み込めた：<b>' + res.ok.length + "本</b>" + (res.ng.length ? "　読めなかった：" + res.ng.length + "本" : "") + "</p>";
    if (res.ng.length) html += '<div class="warnbox">' + res.ng.map(esc).join("<br>") + "</div>";
    for (const b of res.ok) {
      const inRange = (() => { const p = S.frame.toLocal(b.lat, b.lon); return Math.abs(p.x) <= S.site.half && Math.abs(p.z) <= S.site.half; })();
      html += '<div class="imp"><b>' + esc(b.name) + "</b>" + (inRange ? "" : ' <span class="blocked">（模型の範囲の外です）</span>') +
        '<table><tr><th>深さ</th><th>資料の土の名前</th><th>模型の層</th></tr>' +
        b.logs.map((r) => "<tr><td>〜" + r.to + "m</td><td>" + esc(r.soil) + (r.n != null ? "（N=" + r.n + "）" : "") + '</td><td><span class="sw-s" style="background:' + (byId[r.layer] ? byId[r.layer].color : "#999") + '"></span>' + esc(byId[r.layer] ? byId[r.layer].short || byId[r.layer].name : "?") + "</td></tr>").join("") +
        '</table><button data-edit="' + esc(b.id) + '">✏️ 当てはめを直す</button></div>';
    }
    html += '<p class="hint">「模型の層」は土の名前から自動で当てはめています（例：砂礫→れき、土丹→泥岩、N値4以下のやわらかいシルト・粘土→沖積層）。ちがっていたら「当てはめを直す」で変えてください。</p>';
    openDetail(html);
    $("detailBody").querySelectorAll("[data-edit]").forEach((btn) => (btn.onclick = () => {
      const b = S.bores.find((x) => x.id === btn.dataset.edit);
      if (b) openBoreDialog(b); else flashHint("このボーリングは模型の範囲の外です。範囲（半径）を広げてください");
    }));
  }

  // ---------- 新しい場所をつくる ----------
  function openNewSite() {
    $("nsMsg").textContent = "";
    $("newSiteDialog").showModal();
  }
  async function searchPlace() {
    const q = $("nsName").value.trim();
    if (!q) { $("nsMsg").textContent = "学校名や住所を入れてください"; return; }
    $("nsMsg").textContent = "さがしています…";
    try {
      const r = await fetch("https://msearch.gsi.go.jp/address-search/AddressSearch?q=" + encodeURIComponent(q));
      const js = await r.json();
      if (!js.length) { $("nsMsg").textContent = "見つかりませんでした。住所で入れるか、緯度・経度を直接入れてください"; return; }
      const [lon, lat] = js[0].geometry.coordinates;
      $("nsLat").value = lat.toFixed(6); $("nsLon").value = lon.toFixed(6);
      $("nsMsg").textContent = "見つかりました：" + js[0].properties.title + "（ちがう場所なら緯度・経度を直してください）";
    } catch (e) {
      $("nsMsg").textContent = "検索につながりませんでした。地理院地図で場所を右クリックして、緯度・経度を入れてください";
    }
  }
  function createNewSite() {
    const name = $("nsName").value.trim(), lat = parseFloat($("nsLat").value), lon = parseFloat($("nsLon").value);
    if (!name || isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { $("nsMsg").textContent = "名前・緯度・経度を入れてください"; return; }
    const id = "my-" + Date.now().toString(36);
    const list = store.get("chisou3d:customSites", []);
    list.push({ id, name, lat, lon, half: parseInt($("nsRadius").value, 10) });
    store.set("chisou3d:customSites", list);
    location.search = "?site=" + id;
  }

  /** リンクに入れる柱状図データ：公開版に入っていない（この端末で読み込んだ）柱だけ。ids があれば、その柱だけ */
  function linkBoreData(ids) {
    const builtin = new Set((S.site.boreholes || []).map((b) => b.id)), want = ids ? new Set(ids) : null;
    const src = customBores().filter((b) => !b.deleted).concat(S.extraBores || []);
    const seen = new Set(), out = [];
    for (const b of src) {
      if (!b || b.lat == null || builtin.has(b.id) || seen.has(b.id) || (want && !want.has(b.id))) continue;
      seen.add(b.id);
      const o = { id: b.id, name: b.name, lat: +(+b.lat).toFixed(6), lon: +(+b.lon).toFixed(6) };
      for (const k of ["elevation", "source", "url"]) if (b[k] != null && b[k] !== "") o[k] = b[k];
      o.logs = (b.logs || []).map((l) => { const r = { to: l.to, layer: l.layer, soil: l.soil }; if (l.n != null && l.n !== "") r.n = l.n; return r; });
      out.push(o);
    }
    return out;
  }
  /** 画面で作った場所の設定（リンクに入れて、受け取った端末でも開けるように） */
  const customSiteDef = () => (S.site.custom ? customSites.find((c) => c.id === S.site.id) || null : null);
  /** QRコードに入らないほど長いリンクのときは、QRをかかない */
  const QR_MAX = 2200;

  // ---------- 書き出し・読み込み ----------
  function exportBores() {
    return allBoreData().filter((b) => !b.sample).map((b) => {
      const o = { id: b.id, name: b.name, lat: +(+b.lat).toFixed(6), lon: +(+b.lon).toFixed(6) };
      for (const k of ["elevation", "source", "url", "image", "note"]) if (b[k] != null && b[k] !== "") o[k] = b[k];
      o.logs = b.logs;
      return o;
    });
  }
  let ioMode = null;
  function openIO(mode) {
    ioMode = mode;
    const t = $("ioText");
    if (mode === "export") {
      $("ioTitle").textContent = "データを書き出す";
      $("ioHelp").textContent = "ボーリング資料と気づきメモです。「ファイルに保存」して別の端末で読み込めます。ボーリングの部分（boreholes の [ ] の中）を sites/" + S.site.id + ".js の boreholes に貼り付けると、全員の画面にのるようになります。";
      t.value = JSON.stringify({ site: S.site.id, boreholes: exportBores(), notes: S.notes.filter((n) => n.kind !== "home") }, null, 2);
    } else if (mode === "export-notes") {
      $("ioTitle").textContent = "メモを書き出す";
      $("ioHelp").textContent = "「ファイルに保存」して、先生の端末の「データを読み込む」で読み込めます。";
      t.value = JSON.stringify({ site: S.site.id, notes: S.notes.filter((n) => n.kind !== "home") }, null, 2); // 自分の家は送らない
    } else {
      $("ioTitle").textContent = "データを読み込む";
      $("ioHelp").textContent = "書き出したデータ（文字）をここに貼り付けるか、ファイルを選んでください。";
      t.value = "";
    }
    $("ioDownload").classList.toggle("hidden", mode === "import");
    $("ioLoad").classList.toggle("hidden", mode !== "import");
    $("ioDialog").showModal();
  }
  function doImport(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { alert("データの形が正しくありません。"); return; }
    let nb = 0, nn = 0;
    if (Array.isArray(data.boreholes)) {
      const list = customBores();
      for (const b of data.boreholes) {
        if (!b || b.lat == null || !Array.isArray(b.logs)) continue;
        const i = list.findIndex((x) => x.id === b.id);
        if (i >= 0) list[i] = b; else list.push(b);
        nb++;
      }
      store.set(key("bores"), list);
    }
    if (Array.isArray(data.notes)) {
      for (const n of data.notes) {
        if (!n || !n.id || S.notes.some((x) => x.id === n.id)) continue;
        S.notes.push(n);
        nn++;
      }
      store.set(key("notes"), S.notes);
    }
    $("ioDialog").close();
    if (nb) rebuildGeology(true); else buildNotes();
    flashHint("読み込みました（ボーリング " + nb + "本・メモ " + nn + "こ）");
  }
  function download(name, content, type) {
    // iPadなど（指でさわる画面）で画像を保存するときは、共有のメニューを出す →「画像を保存」で写真アプリに入る
    if (typeof content === "string" && /^data:image\//.test(content) && window.matchMedia("(pointer: coarse)").matches && navigator.canShare) {
      try {
        const m = content.match(/^data:([^;]+);base64,(.*)$/), bin = atob(m[2]), u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        const file = new File([u], name, { type: m[1] });
        if (navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file] }).catch((e) => { if (e && e.name !== "AbortError") plainDownload(name, content, type); });
          flashHint("📷 出てきたメニューの「画像を保存」を押すと、写真アプリに入ります");
          return;
        }
      } catch (e) { /* できないときは、ふつうに保存 */ }
    }
    plainDownload(name, content, type);
  }
  function plainDownload(name, content, type) {
    const a = document.createElement("a");
    a.href = typeof content === "string" && content.startsWith("data:") ? content : URL.createObjectURL(new Blob([content], { type: type || "application/json" }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  function stamp() { const d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + "-" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0"); }

  // ---------- カメラの向き ----------
  function setView(kind, instant) {
    const h = S.site.half, cy = ((S.stats.p05 + S.stats.p95) / 2) * S.ve;
    const az = kind === "tilt" && !instant ? controls.getAzimuthalAngle() : 0;
    const t = new THREE.Vector3(0, cy, 0);
    let off;
    if (kind === "top") off = new THREE.Vector3(0, h * 3, 1);
    else if (kind === "side") off = new THREE.Vector3(0, h * 0.25, h * 2.4);
    else off = new THREE.Vector3(0, h * 1.6, h * 2.1);
    off.multiplyScalar(Math.max(1, 1.45 / camera.aspect)); // たて長の画面では遠くから
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), az);
    controls.target.copy(t);
    camera.position.copy(t.clone().add(off));
    controls.update();
  }

  // ---------- 画面の操作 ----------
  let hintTimer = null;
  function setHint(t) { $("hint").textContent = t; $("hint").classList.toggle("hidden", !t); }
  function flashHint(t) { setHint(t); clearTimeout(hintTimer); hintTimer = setTimeout(() => setHint(modeHint()), 3500); }
  function modeHint() {
    return { view: "", section: "✂️ 断面図を作る：柱の旗か地面を、つなぎたい順に2か所以上タップ →「✅ 断面図をつくる」",
      cut: "🔪 赤い線の所で模型を切ります。向き・位置を動かすか、模型をタップして線を動かしてから「この線で切る」",
 note: "📝 メモを置きたい場所をタップ", edit: "➕ ボーリングの場所をタップ（柱をタップすると編集）" }[S.mode];
  }
  function setMode(m) {
    if (m === "pick") m = "section"; // 「柱をえらんで断面図」は「断面図を作る」と同じ入り口にした
    const prev = S.mode;
    S.mode = m;
    if (S.boreSel) endBoreSelect(false);
    if (S.digOn && m !== "view") setDig(false); // ほかのモードにしたら、どこでもボーリングは終わり
    if (window.innerWidth <= 760 && !$("controls").classList.contains("collapsed")) { $("controls").classList.add("collapsed"); updateViewOffset(); } // スマホ：パネルをとじて模型を見やすく
    if (S.section && !(m === "section" && prev === "section")) clearSection();
    S.sectionPts = [];
    S.pickIds = [];
    $("cutBar").classList.add("hidden");
    $("cutGuideBar").classList.toggle("hidden", m !== "cut");
    if (m === "cut") { syncCutGuideUI(); buildCutGuide(); } else if (groups.guide) disposeGroup(groups.guide);
    $("pickBar").classList.toggle("hidden", m !== "section");
    if (m === "section") updatePickBar();
    updateMarkers();
    document.querySelectorAll("#modebar button[data-mode]").forEach((b) => b.classList.toggle("active", b.dataset.mode === m));
    const act = document.querySelector("#modebar button.active"); if (act && act.scrollIntoView) act.scrollIntoView({ block: "nearest", inline: "nearest" });
    setHint(modeHint());
  }

  function buildLegend() {
    // 地層の色（凡例）は、「ボーリングの柱の色分け」に合わせて中身を変える
    //   かんたんな表示：色と、やさしい名前だけ　／　くわしく：説明・柄・（柱を地層の種類以外で分けているときは）模型の地層の色
    const sw = (c) => '<span class="sw" style="background:' + c + '"></span>';
    let simple, full = "";
    if (S.colorBy === "grain") {
      const gs = ["gravel", "sand", "mud", "ash", "fill"].map((g) => Object.assign({}, C.GRAINS[g], { color: grainColor(g) }));
      simple = gs.map((g) => "<li>" + sw(g.color) + esc(g.name) + "</li>");
      full = gs.map((g) => "<li>" + sw(g.color) + "<div>" + esc(g.name) + "<small>" + esc(g.desc || "") + "</small></div></li>").join("");
    } else if (S.colorBy === "custom") {
      const gs = groupsCfg().g;
      simple = gs.map((g) => "<li>" + sw(g.c) + esc(g.n) + "</li>");
      full = gs.map((g) => "<li>" + sw(g.c) + "<div>" + esc(g.n) + "<small>" + esc(g.d || "") + "</small></div></li>").join("");
    } else simple = S.site.layers.map((l, i) => S.visLayers.includes(i) ? "<li>" + sw(l.color) + esc(l.name.replace(/（[^）]*）/g, "").replace(/の層$/, "")) + "</li>" : "");
    $("legendSimple").innerHTML = simple.join("");
    $("legendCol").innerHTML = full;
    $("legendModelHead").classList.toggle("hidden", S.colorBy === "layer");
    $("legendWhat").textContent = { layer: "柱も模型も、地層の種類で色分けしています", grain: "柱を、つぶの大きさで色分けしています", custom: "柱を、先生の仲間分けで色分けしています" }[S.colorBy] || "";
    const ul = $("legend");
    ul.innerHTML = "";
    S.site.layers.forEach((l, i) => {
      const li = document.createElement("li");
      const present = S.visLayers.includes(i);
      const o = C.ORIGINS[l.origin];
      const lp = layerPatOf(i);
      li.innerHTML = '<span class="sw" style="background:' + l.color + '">' + (lp ? patSwatch(l.color, lp) : "") + '</span><div>' + (o ? '<span class="origin" title="' + o.name + 'でできた">' + o.icon + "</span>" : "") + esc(l.name) + (present ? "" : ' <span style="color:#999">（資料なし）</span>') +
        (lp ? '<span class="patnote">柄：' + esc(C.Pattern.NAMES[lp.id]) + "所が多い（資料の約" + Math.round(lp.share * 100) + "%）</span>" : "") + "<small>" + esc(l.desc || "") + "</small></div>";
      li.onclick = () => li.classList.toggle("open");
      ul.appendChild(li);
    });
    // 柄の凡例
    const pl = $("patLegend");
    pl.classList.toggle("hidden", !S.pattern);
    pl.innerHTML = '<li class="pathead">柄＝まじっている物（色は どの層か）</li>' + ["dots", "circ", "dash", "vee"].map((id) =>
      '<li><span class="sw">' + patSwatch("#dfe3e0", { id }) + "</span><div>" + esc(C.Pattern.NAMES[id]) + "</div></li>").join("") +
      '<li><span class="sw">' + patSwatch("#dfe3e0", { id: "dots", id2: "dash" }) + "</span><div>" + esc(C.Pattern.NAMES.alt) + "<small>2つの柄を重ねる（例：砂・泥岩互層＝点＋横線）</small></div></li>" +
      '<li><span class="sw">' + patSwatch("#dfe3e0", { id: "dots", weak: true }) + "</span><div>柄がまばら＝少しまじる（〇〇混り）<small>こい柄は「〇〇質」（かなりまじる）</small></div></li>";
    // つぶの大きさの凡例
    const gl = $("grainLegend");
    gl.innerHTML = S.colorBy === "custom"
      ? groupsCfg().g.map((g) => '<li><span class="sw" style="background:' + g.c + '"></span><div>' + esc(g.n) + "<small>" + esc(g.d || "") + "</small></div></li>").join("")
      : ["gravel", "sand", "mud", "ash", "fill"].map((g) => '<li><span class="sw" style="background:' + grainColor(g) + '"></span><div>' + C.GRAINS[g].name + "<small>" + esc(C.GRAINS[g].desc) + "</small></div></li>").join("");
    gl.classList.add("hidden"); // 柱の色の見本は「地層の色（凡例）」にまとめた
    $("peelRange").max = Math.max(0, S.visLayers.length - 1);
    $("peelRange").value = S.peel;
    updatePeelLabel();
  }
  function updatePeelLabel() {
    const L = S.site.layers;
    let t = "地面（地図）";
    if (S.peel > 0) {
      const removed = S.visLayers.filter((i) => S.peeled.has(i)).map((i) => L[i].short || L[i].name);
      t = "はがした層：" + removed.join("・");
    }
    $("peelLabel").textContent = t;
    buildPeelChecks();
  }
  /** 地層をはがす：層ごとのチェック。外した層だけが はがれる（その上にのっている層は、その場所だけ いっしょに はがれる） */
  function buildPeelChecks() {
    const box = $("peelChecks");
    if (!box) return;
    const L = S.site.layers;
    // 断面を切っているときは、その断面にある層がわかるように
    let inSec = null;
    if (S.section) {
      inSec = new Set();
      for (const smp of S.section.samples) L.forEach((_, li) => { if (smp.tops[li] - smp.bots[li] > 0.3) inSec.add(li); });
    }
    box.innerHTML = "";
    // はがし方：1つずつ／新しい順にまとめて（時代をさかのぼる）
    const mode = S.peelMode || "one";
    const seg = document.createElement("div");
    seg.className = "seg peelmode";
    seg.innerHTML = '<button type="button" data-pm="one">1つずつ</button><button type="button" data-pm="age">新しい順にまとめて</button>';
    seg.querySelectorAll("button").forEach((b) => {
      b.classList.toggle("on", b.dataset.pm === mode);
      b.onclick = () => {
        S.peelMode = b.dataset.pm; store.set("chisou3d:peelMode", S.peelMode);
        if (S.peelMode === "age" && S.peel) { // いちばん下の はがした層までを、まとめて はがす
          const deepest = Math.max(...S.visLayers.map((li, k) => (S.peeled.has(li) ? k : -1)));
          setPeeled(new Set(S.visLayers.slice(0, deepest + 1)));
          buildAll();
        }
        updatePeelLabel();
      };
    });
    box.appendChild(seg);
    const hp = document.createElement("p");
    hp.className = "hint";
    hp.textContent = mode === "age"
      ? "⏪ 外した層と、それより新しい層（一覧で上の層）を まとめて はがします。時代をさかのぼるように見られます"
      : "チェックを外した層だけを はがします。のこした層は、下の層をはがしても もとの高さのまま（宙にういて）見えます";
    box.appendChild(hp);
    if (inSec) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "✂️ いまの断面にある層は、名前が太字です";
      box.appendChild(p);
    }
    S.visLayers.forEach((li, k) => {
      const l = L[li];
      const off = S.peeled.has(li), last = k === S.visLayers.length - 1;
      const lab = document.createElement("label");
      lab.className = "peelrow" + (off ? " off" : "") + (inSec && !inSec.has(li) ? " notinsec" : "") + (inSec && inSec.has(li) ? " insec" : "");
      lab.innerHTML = '<input type="checkbox"' + (off ? "" : " checked") + (last ? " disabled" : "") + '><i style="background:' + l.color + '"></i>' + (originTag(l) || "") + esc(l.short || l.name) +
        (last ? "<small>（いちばん下の土台）</small>" : inSec && !inSec.has(li) ? "<small>（この断面にはない）</small>" : "");
      if (!last) {
        // 「この層だけ」：ほかの層をはがして、この層がどこに広がっているかを見る（いちばん下の土台は残す）
        const solo = document.createElement("button");
        solo.type = "button"; solo.className = "solo"; solo.textContent = "👁 だけ";
        solo.dataset.tip = (l.short || l.name) + "だけを残して、どこに広がっているかを見ます";
        solo.onclick = (e) => {
          e.preventDefault(); e.stopPropagation();
          if (S.hideStrata) return flashHint("⚠ いまは「地下の地層をかくす」がオンなので、地層をはがせません");
          S.peelMode = "one"; store.set("chisou3d:peelMode", "one");
          setPeeled(new Set(S.visLayers.filter((x, kk) => x !== li && kk !== S.visLayers.length - 1)));
          updatePeelLabel(); buildAll();
          flashHint("👁 " + (l.short || l.name) + "だけを残しました（下の灰色は土台の泥岩）");
        };
        lab.appendChild(solo);
      }
      lab.querySelector("input").onchange = (e) => {
        if (S.hideStrata) { e.target.checked = true; flashHint("⚠ いまは「地下の地層をかくす」がオンなので、地層をはがせません。左のパネルのチェックを外してください"); return; }
        let set;
        if ((S.peelMode || "one") === "age") set = new Set(S.visLayers.slice(0, e.target.checked ? k : k + 1));
        else { set = new Set(S.peeled); if (e.target.checked) set.delete(li); else set.add(li); }
        setPeeled(set);
        updatePeelLabel();
        buildAll();
      };
      box.appendChild(lab);
    });
    if (S.peel) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "link"; b.textContent = "↺ 全部もとにもどす";
      b.onclick = () => { setPeeled(new Set()); updatePeelLabel(); buildAll(); };
      box.appendChild(b);
    }
  }

  /** 仲間分けを決める画面 */
  function openGroupDialog() {
    let cfg = JSON.parse(JSON.stringify(groupsCfg()));
    cfg.m = cfg.m || {};
    // この場所の資料の名前（多い順）
    const cnt = {};
    for (const b of S.allBores || S.bores) for (const sg of b.segs) if (sg.soil) cnt[sg.soil] = (cnt[sg.soil] || 0) + 1;
    const soils = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || a.localeCompare(b, "ja"));
    const draw = () => {
      $("grpList").innerHTML = cfg.g.map((g, i) => '<div class="grprow" data-i="' + i + '">' +
        '<input type="color" data-f="c" value="' + g.c + '"><input type="text" data-f="n" value="' + esc(g.n) + '" placeholder="仲間の名前">' +
        '<input type="text" data-f="k" value="' + esc(g.k.join("、")) + '" placeholder="ふくまれる言葉（、で区切る）">' +
        '<label class="toggle"><input type="checkbox" data-f="f"' + (g.f ? " checked" : "") + '>先に見る</label>' +
        '<input type="text" data-f="d" value="' + esc(g.d || "") + '" placeholder="説明（凡例に出ます）">' +
        '<button type="button" data-del="' + i + '" title="この仲間を消す">✕</button></div>').join("");
      const opts = (sel) => '<option value="">自動</option>' + cfg.g.map((g, i) => '<option value="' + i + '"' + (sel === i ? " selected" : "") + ">" + esc(g.n) + "</option>").join("");
      $("grpSoils").innerHTML = soils.length ? '<table class="grptbl"><tr><th>資料の土の名前</th><th>数</th><th>仲間</th></tr>' + soils.map((so) => {
        const auto = groupIdx(so, { g: cfg.g, m: {} }), fixed = cfg.m[so];
        return '<tr><td>' + esc(so) + "</td><td>" + cnt[so] + '</td><td><select data-soil="' + esc(so) + '">' + opts(fixed != null ? fixed : null).replace('<option value="">自動</option>', '<option value="">自動（' + esc(auto >= 0 ? cfg.g[auto].n : "その他") + "）</option>") + "</select></td></tr>";
      }).join("") + "</table>" : '<p class="hint">この場所には、まだ資料がありません。</p>';
    };
    const readList = () => {
      $("grpList").querySelectorAll(".grprow").forEach((row) => {
        const g = cfg.g[+row.dataset.i];
        g.c = row.querySelector('[data-f="c"]').value;
        g.n = row.querySelector('[data-f="n"]').value.trim() || "（名前なし）";
        g.k = row.querySelector('[data-f="k"]').value.split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean);
        g.f = row.querySelector('[data-f="f"]').checked ? 1 : 0;
        g.d = row.querySelector('[data-f="d"]').value.trim();
      });
    };
    $("grpList").onchange = () => { readList(); draw(); };
    $("grpList").onclick = (e) => {
      const d = e.target.closest("[data-del]"); if (!d) return;
      readList();
      const i = +d.dataset.del;
      cfg.g.splice(i, 1);
      // 1つずつ決めた所の番号をずらす
      for (const k in cfg.m) { if (cfg.m[k] === i) delete cfg.m[k]; else if (cfg.m[k] > i) cfg.m[k]--; }
      draw();
    };
    $("grpSoils").onchange = (e) => { const sel = e.target.closest("[data-soil]"); if (!sel) return; if (sel.value === "") delete cfg.m[sel.dataset.soil]; else cfg.m[sel.dataset.soil] = +sel.value; };
    $("grpAdd").onclick = () => { readList(); cfg.g.push({ n: "新しい仲間", c: "#88aa66", k: [], d: "" }); draw(); };
    $("grpReset").onclick = () => { if (confirm("はじめの仲間分けにもどしますか？（1つずつ決めた所も消えます）")) { cfg = JSON.parse(JSON.stringify(DEFAULT_GROUPS)); draw(); } };
    $("grpPresets").innerHTML = Object.entries(GROUP_PRESETS).map(([k, p]) => '<button type="button" data-preset="' + k + '">' + esc(p.label) + "</button>").join("");
    $("grpPresets").onclick = (e) => {
      const b = e.target.closest("[data-preset]"); if (!b) return;
      if (Object.keys(cfg.m || {}).length && !confirm("見本の仲間分けにすると、1つずつ決めた所は消えます。よいですか？")) return;
      const pr = GROUP_PRESETS[b.dataset.preset];
      cfg = JSON.parse(JSON.stringify({ v: 2, g: pr.g, m: {} }));
      draw();
      flashHint(pr.label + " にしました。「決める」を押すと使えます");
    };
    $("grpSave").onclick = () => {
      readList();
      cfg.v = 2; store.set("chisou3d:groups", cfg);
      S.groupsShared = null;
      $("groupDialog").close();
      if (S.colorBy !== "custom") $("colorBySelect").value = "custom";
      $("colorBySelect").dispatchEvent(new Event("change"));
      flashHint("✏️ 仲間分けを決めました。柱の色と名前が、この仲間で出ます");
    };
    draw();
    $("groupDialog").showModal();
  }
  /** 先生どうしで共有するリンク（子ども用のしばりはつけない） */
  async function openTeacherShare() {
    const only = S.onlySel ? [...S.onlySel] : [];
    const allCustom = linkBoreData(null), selCustom = linkBoreData(only);
    if (!$("tshareDialog").open) $("tshareAll").checked = !only.length; // えらんだ柱がないときは、読み込んだ柱を全部
    $("tshareAllN").textContent = "（" + allCustom.length + "本）";
    $("tshareAllRow").classList.toggle("hidden", !allCustom.length);
    const bd = $("tshareAll").checked ? allCustom : selCustom;
    const st = captureState({ strokes: true, tonly: only, bd });
    const link = baseUrl() + "#k=" + (await packState(st));
    $("tshareOut").value = link;
    const qrOk = link.length <= QR_MAX;
    $("tshareQr").classList.toggle("hidden", !qrOk); $("tshareQrSave").disabled = !qrOk;
    if (qrOk) drawQr($("tshareQr"), link);
    const cs = customSiteDef();
    $("tshareInfo").innerHTML = "えらんだ柱：<b>" + only.length + "本</b>" + (only.length ? "" : "（☰パネルの「📍 表示する柱をえらぶ」で、えらんでから開くと入ります）") +
      "　柱状図のデータ：<b>" + bd.length + "本</b>（この端末で読み込んだ柱）" +
      "　柱の色：<b>" + ({ layer: "地層の種類", grain: "つぶの大きさ", custom: "先生の仲間分け" }[S.colorBy] || "") + "</b>" +
      (cs ? "<br>画面で作った場所「" + esc(cs.name) + "」の設定も入っています（受け取った先生の端末にも、この場所ができます）。" : "") +
      (qrOk ? "" : '<br><span class="warn">⚠ 柱状図のデータが多いので、QRコードにはできません。リンクをコピーして、メールやTeamsで送ってください。</span>') +
      (location.protocol === "file:" ? '<br><span class="warn">⚠ パソコンの中のファイルを開いているので、ほかの人は開けません。公開しているアドレスで開いてから作ってください。</span>' : "");
    if (!$("tshareDialog").open) $("tshareDialog").showModal();
  }
  function initUI() {
    $("btnGroups").onclick = openGroupDialog;
    $("btnColors").onclick = openColorDialog;
    // 先生モードの「授業の準備」：ほかの場所にあるボタンへの近道
    $("teacherTools").addEventListener("click", (e) => {
      const j = e.target.closest("[data-jump]"), h = e.target.closest("[data-help]");
      if (j) $(j.dataset.jump).click();
      if (h) C.Help.openHelp(7); // 「先生向け」のタブ
    });
    $("btnTShare").onclick = openTeacherShare;
    $("tshareAll").onchange = openTeacherShare;
    const keepT = (quiet) => { const ok = libAdd({ kind: "teacher", title: $("tshareName").value.trim() || S.site.title + "（えらんだ柱 " + (S.onlySel ? S.onlySel.size : 0) + "本）", link: $("tshareOut").value, n: S.onlySel ? S.onlySel.size : 0 }); if (!quiet && ok) flashHint("💾 「🗂 保存した画面」に保存しました"); };
    $("tshareKeep").onclick = () => keepT(false);
    $("tshareName").onchange = () => { const all = libList(), e = all.find((x) => x.link === $("tshareOut").value); if (e) { e.title = $("tshareName").value.trim() || e.title; libSave(all); } };
    $("btnLib").onclick = showLib;
    $("tshareCopy").addEventListener("click", () => keepT(true));
    $("tshareQrSave").addEventListener("click", () => keepT(true));
    $("tshareCopy").onclick = async () => { try { await navigator.clipboard.writeText($("tshareOut").value); } catch (e) { $("tshareOut").select(); document.execCommand("copy"); } flashHint("📋 先生用のリンクをコピーしました"); };
    $("tshareQrSave").onclick = () => download("QRコード-先生用-" + S.site.title + ".png", $("tshareQr").toDataURL("image/png"));
    S.showThick = true; // 層の厚さ（m）は、いつも柱の中に出す（切りかえボタンはなくした）
    S.straw = store.get("chisou3d:straw", true);
    S.strawScale = store.get("chisou3d:strawScale", 5);
    S.colorBy = store.get("chisou3d:colorBy", "layer");
    $("colorBySelect").value = S.colorBy;
    $("colorBySelect").onchange = () => {
      S.colorBy = $("colorBySelect").value;
      store.set("chisou3d:colorBy", S.colorBy);
      buildBores(); buildLegend();
      if (S.section) openSectionSheet();
      if ($("detail").dataset.bore) showBore($("detail").dataset.bore);
      if (S.kid) applyKidFixed();
    };
    const hs = $("hazardChecks");
    for (const k in C.HAZARDS) {
      const lab = document.createElement("label"); lab.className = "toggle";
      lab.innerHTML = '<input type="checkbox" data-hz="' + k + '"> ' + esc(C.HAZARDS[k].name);
      lab.firstChild.onchange = (e) => toggleHazard(k, e.target.checked);
      hs.appendChild(lab);
    }
    const rs = $("reliefSelect");
    for (const k in RELIEF) rs.add(new Option(RELIEF[k], k));
    rs.onchange = () => setRelief(rs.value);
    bindHoverElevation();
    const ms = $("mapSelect");
    const groupsEl = {};
    for (const k in C.MAP_TYPES) {
      const g = C.MAP_TYPES[k].group;
      if (!g) { ms.add(new Option(C.MAP_TYPES[k].name, k)); continue; }
      if (!groupsEl[g]) { groupsEl[g] = document.createElement("optgroup"); groupsEl[g].label = "── " + g + " ──"; ms.appendChild(groupsEl[g]); }
      groupsEl[g].appendChild(new Option(C.MAP_TYPES[k].name, k));
    }
    ms.onchange = () => setMap(ms.value);
    const ss = $("siteSelect");
    for (const s of C.SITE_LIST) ss.add(new Option("場所：" + s.title, s.id, false, s.id === S.site.id));
    for (const c of customSites) ss.add(new Option("場所：" + c.name + "（この端末で作成）", c.id, false, c.id === S.site.id));
    ss.add(new Option("＋ 新しい場所をつくる…", "__new__"));
    ss.onchange = () => {
      if (ss.value === "__new__") { ss.value = S.site.id; return openNewSite(); }
      location.search = "?site=" + encodeURIComponent(ss.value);
    };
    $("nsCreate").onclick = createNewSite;
    $("btnNewSite").onclick = openNewSite;
    initQr();
    $("nsSearch").onclick = searchPlace;
    $("nsLatLon").addEventListener("input", () => {
      const m = $("nsLatLon").value.match(/(-?\d+\.\d+)[,\s、]+(-?\d+\.\d+)/);
      if (m) { $("nsLat").value = m[1]; $("nsLon").value = m[2]; }
    });

    $("veRange").value = S.ve;
    $("veValue").textContent = "×" + S.ve;
    $("veRange").oninput = () => {
      const old = S.ve;
      S.ve = parseFloat($("veRange").value);
      $("veValue").textContent = "×" + S.ve;
      const f = S.ve / old;
      controls.target.y *= f;
      camera.position.y = controls.target.y + (camera.position.y - controls.target.y);
      buildAll();
    };
    $("opacityRange").oninput = () => { S.savedOpacity = null; S.opacity = parseFloat($("opacityRange").value); applyOpacity(); };
    const peelBlocked = () => {
      $("peelRange").value = 0;
      flashHint("⚠ いまは「地下の地層をかくす」がオンなので、地層をはがせません。左のパネルのチェックを外してください");
      $("peelLabel").innerHTML = '<span class="blocked">⚠ 「地下の地層をかくす」のチェックを外すと、はがせます</span>';
    };
    $("peelRange").oninput = () => {
      if (S.hideStrata) return peelBlocked();
      setPeeled(new Set(S.visLayers.slice(0, parseInt($("peelRange").value, 10)))); updatePeelLabel(); buildAll();
    };
    $("peelRange").addEventListener("pointerdown", () => { if (S.hideStrata) peelBlocked(); });
    const chk = (id, fn) => ($(id).onchange = () => fn($(id).checked));
    // 柱状図（ボーリングの柱）を地図から見えなくする：メニューのチェックと、下のバーのボタンは同じ
    const setBores = (v) => { S.showBores = v; $("chkBores").checked = v; applyVisibility(); if (!v && $("detail").dataset.bore) $("detail").classList.add("hidden"); };
    chk("chkBores", setBores);
    S.lift = false; // 「柱を地上に引き出す」はなくした
    // 柄で「まじっている物」を表示（切ると、前と同じ 色だけ）
    S.pattern = store.get("chisou3d:pattern", true);
    $("chkPattern").checked = S.pattern;
    const setPattern = (v) => {
      S.pattern = !!v; $("chkPattern").checked = S.pattern; store.set("chisou3d:pattern", S.pattern);
      buildLegend(); buildAll(); if (S.section) openSectionSheet();
    };
    S.setPattern = setPattern;
    chk("chkPattern", setPattern);
    // 柱の高さ：資料の高さ ⇔ 今の地面にそろえる
    const setAlign = (v) => {
      S.alignBores = !!v; store.set("chisou3d:alignBores", S.alignBores);
      $("alignRec").classList.toggle("on", !S.alignBores); $("alignGround").classList.toggle("on", S.alignBores);
      buildBores(); applyVisibility();
      if (S.section) { if (S.mode === "cut") buildAll(); openSectionSheet(); }
    };
    S.setAlign = setAlign;
    // ずれの大きい柱をかくす（5m／10m）・推定からも外す
    $("gapOff").onclick = () => setGap(0, S.gapModel);
    $("gap5").onclick = () => setGap(5, S.gapModel);
    $("gap10").onclick = () => setGap(10, S.gapModel);
    $("chkGapModel").onchange = () => setGap(S.gapHide, $("chkGapModel").checked);
    S.setGap = setGap;
    updateGapUI();
    $("alignRec").onclick = () => setAlign(false);
    $("alignGround").onclick = () => setAlign(true);
    $("alignWhy").onclick = () => { const o = $("alignWhyBody").classList.toggle("hidden"); $("alignWhy").classList.toggle("open", !o); };
    S.alignBores = !!store.get("chisou3d:alignBores", false);
    $("alignRec").classList.toggle("on", !S.alignBores); $("alignGround").classList.toggle("on", S.alignBores);
    const setRiver = (v) => { S.showRivers = v; $("chkRiver").checked = v; $("qRiver").classList.toggle("on", v); buildRivers(); if (S.section) openSectionSheet(); };
    chk("chkRiver", setRiver);
    const setRail = (v) => { S.showRails = v; $("chkRail").checked = v; $("qRail").classList.toggle("on", v); buildRails(); };
    chk("chkRail", setRail);
    $("qRail").onclick = () => setRail(!S.showRails);
    // 流域・分水界
    const setBasin = (v) => { S.showBasin = v; $("chkBasin").checked = v; if (v) S.cardClosed.basinCard = false; applyTexture(); basinCard(v); };
    chk("chkBasin", setBasin);
    // 表示する柱をえらぶ
    $("onlyBoresPick").onclick = startBoreSelect;
    $("onlyBoresList").onclick = showSelectedList;
    $("onlyBoresUndo").onclick = showSelHist;
    // 🔍 番号（①②… / 10）で柱状図をさがして、その場所へとぶ
    const goNum = () => {
      const raw = $("numFind").value.trim(); if (!raw) return;
      const z = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
      const n = /^\d+$/.test(z) ? parseInt(z, 10) : numOf(z);
      const all = S.allBores || S.bores, hit = n > 0 && all.find((b) => numOf(nickOf(b.id)) === n);
      if (!hit) { flashHint("🔍 " + (n > 0 ? circled(n) : raw) + " の柱状図は見つかりませんでした（番号をつけた柱だけ さがせます）"); return; }
      if (!S.bores.includes(hit) && S.onlyOn) setOnlyOn(false); // かくれていたら、全部の柱を出す
      if (S.mode !== "view") setMode("view");
      focusOn(hit.x, hit.z, groundAt(hit.x, hit.z)); showBore(hit.id);
      if (window.innerWidth <= 760) $("controls").classList.add("collapsed");
    };
    $("numFindGo").onclick = goNum;
    $("numFind").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); goNum(); } };
    // 🔢 えらんだ柱に、学校から近い順の番号を自動でつける（はじめはオフ）
    $("chkAutoNum").checked = !!store.get("chisou3d:autoNum", false);
    $("chkAutoNum").onchange = () => {
      const on = $("chkAutoNum").checked; store.set("chisou3d:autoNum", on);
      if (on) { numberSelected(false, true); flashHint("🔢 えらんだ柱に、学校から近い順に番号をつけました。えらび直すと、自動でつけ直します"); }
      else if (confirm("今ついている番号（①②…）も外しますか？\n（自分でつけた名前は残ります）")) numberSelected(true);
    };
    updateSelHistBtn();
    // ほかのタブ（同じ端末）でえらんだ柱を変えたら、こちらも合わせる
    window.addEventListener("storage", (e) => {
      if (S.kidOnly || S.boreSel || (e.key !== key("showOnly") && e.key !== key("showOnlyOn"))) return;
      const so = store.get(key("showOnly"), null);
      S.onlySel = so && so.length ? new Set(so) : null;
      S.onlyOn = !!S.onlySel && store.get(key("showOnlyOn"), true);
      S.showOnly = S.onlyOn ? S.onlySel : null;
      applyShowOnlyList(); buildBores(); applyVisibility(); updateOnlyBoresUI(); updateSelHistBtn();
    });
    // この端末の保存（えらんだ柱・メモなど）を、ブラウザが勝手に消さないようにたのむ
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* なくても使える */ }
    $("btnUsage").onclick = showUsage;
    $("btnSelList").onclick = () => { if (!selectedBoreList().length) { flashHint("📍 先に ☰パネルの「📍 表示する柱をえらぶ」で柱をえらんでください"); startBoreSelect(); return; } showSelectedList(); };
    $("onlyBoresReset").onclick = () => { if (confirm("えらんだ柱を消して、全部の柱を表示にもどしますか？")) clearShowOnly(); };
    $("onlyAll").onclick = () => setOnlyOn(false);
    $("onlySelBtn").onclick = () => setOnlyOn(true);
    $("selOk").onclick = () => endBoreSelect(true);
    $("selCancel").onclick = () => endBoreSelect(false);
    $("selAll").onclick = () => { S.boreSel = new Set(S.allBores.map((b) => b.id)); buildBores(); updateSelBar(); };
    $("selNone").onclick = () => { S.boreSel = new Set(); buildBores(); updateSelBar(); };
    $("selFromSec").onclick = () => {
      if (!S.sectionBores || !S.sectionBores.length) return flashHint("先に断面図を作ると、その断面図に出ている柱をまとめてえらべます");
      S.sectionBores.forEach((b) => S.boreSel.add(b.id)); buildBores(); updateSelBar();
    };
    updateOnlyBoresUI();
    // 学習の道具
    $("btnDig").onclick = () => setDig(!S.digOn);
    $("btnSheet").onclick = printWorksheet;
    $("btnSTL").onclick = openPrintDialog;
    $("qRiver").onclick = () => setRiver(!S.showRivers);
    // 谷戸：この模型の中に谷戸があるときだけボタンを出す
    const setYato = (v) => { S.showYato = v; store.set("chisou3d:yato", v); $("chkYato").checked = v; $("qYato").classList.toggle("on", v); buildYato(); if (S.section) openSectionSheet(); };
    chk("chkYato", setYato);
    $("qYato").onclick = () => setYato(!S.showYato);
    // 柱の名前（🔍の名札）を出す・かくす
    // 柱の名前：名前あり → ● だけ → 名前も●もなし（柱そのものは出たまま）
    const BN = { name: ["🏷 柱：名前あり", "柱の名前と旗を出しています（押すと ● だけ）"], dot: ["● 柱：●だけ", "名前をかくして ● の旗だけ出しています（押すと 名前も●もなし）"], none: ["🚫 柱：名前も●もなし", "名前も旗も出していません（押すと 名前あり）"] };
    const setBoreNames = (v) => {
      if (v === true) v = "name"; if (v === false) v = "dot"; if (!BN[v]) v = "name";
      S.boreNames = v; store.set("chisou3d:boreNames", v);
      $("boreNamesSelect").value = v;
      if (groups.bores) buildBores();
    };
    S.setBoreNames = setBoreNames;
    $("boreNamesSelect").onchange = () => { setBoreNames($("boreNamesSelect").value); if (S.boreNames === "name" && !S.labels) { $("chkLabels").checked = true; $("chkLabels").dispatchEvent(new Event("change")); } };
    setBoreNames(store.get("chisou3d:boreNames", "name"));
    const hasYato = yatoList().length > 0;
    $("qYato").classList.toggle("hidden", !hasYato);
    $("chkYato").parentElement.classList.toggle("hidden", !hasYato);
    if (hasYato) setYato(store.get("chisou3d:yato", false));
    S.autoMarksOn = store.get("chisou3d:autoMarks", true);
    $("chkAutoMarks").checked = S.autoMarksOn;
    chk("chkAutoMarks", (v) => { S.autoMarksOn = v; store.set("chisou3d:autoMarks", v); buildLabels(); });
    // 設定ファイルに目印（国土地理院の注記から作ったもの）があればそれを使い、なければOpenStreetMapから取る
    const marksReady = S.site.mapMarks ? Promise.resolve(S.site.mapMarks.map((m) => Object.assign({ area: 0 }, m))) : loadAutoMarks().then((l) => {
      if (l) S.site.mapMarks = l.filter((m) => m.icon === "🌊"); // 川の名前
      if (S.showRivers) buildRivers();
      if (S.marksSource === "gsi") gsiAttr();
      return l;
    });
    const gsiAttr = () => ($("attribution").innerHTML = $("attribution").innerHTML.replace(/目印：<a[^>]*>[^<]*<\/a>/, '目印：<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院（地図情報）</a>'));
    if (S.site.mapMarks) $("attribution").innerHTML = $("attribution").innerHTML.replace(/目印：<a[^>]*>[^<]*<\/a>/, '目印：<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院（地図情報）</a>');
    marksReady.then((list) => {
      if (!list) { S.autoMarksFailed = true; list = []; }
      S.autoMarks = list;
      buildMarkCats();
      buildLabels();
      // 公園・公共施設は地理院の地図の文字には少ないので、OpenStreetMapからおぎなう（つながらなければ、そのまま）
      loadOsmExtra().then((ex) => {
        if (!ex || !ex.length) return;
        const names = new Set(S.autoMarks.map((m) => m.name));
        S.autoMarks = S.autoMarks.concat(ex.filter((m) => !names.has(m.name)));
        S.osmExtra = true;
        buildMarkCats();
        if (!/OpenStreetMap/.test($("attribution").innerHTML)) $("attribution").insertAdjacentHTML("beforeend", ' ／ 公園など：<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>');
        buildLabels();
      }).catch(() => {});
    });
    // 目印の種類ごとの表示
    buildMarkCats();
    $("btnXml").onclick = () => xmlInput.click();
    const xmlInput = document.createElement("input");
    xmlInput.type = "file"; xmlInput.accept = ".xml,.XML,.json"; xmlInput.multiple = true;
    xmlInput.onchange = async () => {
      const files = Array.from(xmlInput.files || []);
      xmlInput.value = "";
      if (!files.length) return;
      const res = await C.BoringXML.readFiles(files, S.site.layers.map((l) => l.id));
      if (res.ok.length) {
        const list = customBores();
        for (const b of res.ok) { const i = list.findIndex((x) => x.id === b.id); if (i >= 0) list[i] = b; else list.push(b); }
        store.set(key("bores"), list);
        rebuildGeology(true);
      }
      showImportResult(res);
    };
    const rs2 = $("radiusSelect");
    const dr = S.site.dataRadius;
    for (const km of [0.5, 1, 1.5, 2, 2.5, 3]) rs2.add(new Option("半径 " + km + "km（" + km * 2 + "km四方）" + (dr && km * 1000 > dr ? "※資料は" + dr / 1000 + "kmまで" : ""), km * 1000));
    if (![500, 1000, 1500, 2000, 2500, 3000].includes(S.site.half)) rs2.add(new Option("半径 " + S.site.half / 1000 + "km", S.site.half));
    rs2.value = S.site.half;
    rs2.onchange = () => {
      store.set(key("half"), parseInt(rs2.value, 10));
      // 前回の続きにも、新しい範囲を入れる（見る角度は範囲で変わるので、はじめの角度にする）
      const rsm = store.get(S.resumeKey, null); if (rsm) { rsm.r = parseInt(rs2.value, 10); delete rsm.cam; delete rsm.pts; store.set(S.resumeKey, rsm); }
      S.noResumeSave = true;
      const u = new URL(location.href);
      u.searchParams.delete("r");
      location.href = u.href;
    };
    chk("chkLabels", (v) => { S.labels = v; applyVisibility(); S.dcDirty = true; });
    // 名前の大きさ・重なる名前をかくす
    S.labelK = +store.get("chisou3d:labelK", 0.8);
    $("labelSize").value = String(S.labelK);
    $("labelSize").onchange = () => { S.labelK = +$("labelSize").value; if (!S.kid) store.set("chisou3d:labelK", S.labelK); buildLabels(); buildBores(); buildNotes(); S.dcDirty = true; };
    S.declutter = store.get("chisou3d:declutter", true);
    $("chkDeclutter").checked = S.declutter;
    chk("chkDeclutter", (v) => { S.declutter = v; if (!S.kid) store.set("chisou3d:declutter", v); S.dcDirty = true; });
    S.wallBlank = store.get("chisou3d:wallBlank", false);
    $("chkWallBlank").checked = S.wallBlank;
    chk("chkWallBlank", (v) => { S.wallBlank = v; if (!S.kid) store.set("chisou3d:wallBlank", v); buildWalls(); });
    chk("chkNotes", (v) => { S.showNotes = v; applyVisibility(); });
    chk("chkRing", (v) => { S.ring = v; applyVisibility(); });
    chk("chkTeacher", (v) => {
      S.teacher = v;
      $("teacherTools").classList.toggle("hidden", !v);
      document.querySelectorAll(".teacher-only").forEach((e) => e.classList.toggle("hidden", !v));
      if (!v && S.mode === "edit") setMode("view");
    });
    $("chkSample").checked = S.sampleOn;
    chk("chkSample", (v) => {
      S.sampleOn = v;
      const prefs = store.get(key("prefs"), {});
      prefs.sampleOn = v;
      store.set(key("prefs"), prefs);
      rebuildGeology(true);
    });
    // 地層をかくす（予想用）
    const hideLbl = document.createElement("label");
    hideLbl.innerHTML = '<input type="checkbox" id="chkHide"> 地下の地層をかくす（予想するとき用）';
    document.querySelector(".checks").insertBefore(hideLbl, $("advSettings")); // くわしい設定の外（よく使うので）
    chk("chkHide", (v) => {
      S.hideStrata = v;
      $("peelRange").classList.toggle("locked", v);
      if (v) { setPeeled(new Set()); $("peelRange").value = 0; $("secShowModel").checked = false; }
      updatePeelLabel();
      $("secShowModel").disabled = v;
      buildAll();
      if (S.section) openSectionSheet();
    });
    // はじめは地下の地層をかくしておく（予想してから見るため）。前回の続き・配ったリンクに入っていれば、そちらにする
    S.hideStrata = true; $("chkHide").checked = true;
    $("peelRange").classList.add("locked"); $("secShowModel").checked = false; $("secShowModel").disabled = true;

    document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => setView(b.dataset.view)));
    document.querySelectorAll("#modebar button[data-mode]").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
    $("menuNote").onclick = () => setMode("note");
    $("btnFresh").onclick = () => {
      if (!confirm("前回の続きの見え方をやめて、はじめの画面で開きなおしますか？\n（メモ・目印・えらんだ柱・写真などは消えません）")) return;
      S.noResumeSave = true; store.del ? store.del(S.resumeKey) : store.set(S.resumeKey, null); location.reload();
    };
    // 地層の色（凡例）：はじめはかんたんな表示。「くわしく」で説明・柄も
    const setLL = (more) => { $("legendFull").classList.toggle("hidden", !more); $("legendSimple").classList.toggle("hidden", more); $("llMore").textContent = more ? "かんたんに ▴" : "くわしく ▸"; store.set("chisou3d:llMore", more); };
    setLL(!!store.get("chisou3d:llMore", false));
    $("llMore").onclick = () => setLL($("legendFull").classList.contains("hidden"));
    // 地層をはがす：チェックは「えらぶ」を押したときだけ出す
    $("peelOpen").onclick = () => { const open = $("peelChecks").classList.toggle("hidden") === false; $("peelOpen").textContent = open ? "とじる ▴" : "えらぶ ▸"; };
    // 画面の下のボタン・左のパネル・説明のバー・「動かす」が重ならないように、実際の位置を測ってすきまを空ける
    let layoutRaf = 0;
    const layoutUI = () => {
      layoutRaf = 0;
      const root = document.documentElement.style, mb = $("modebar"), np = $("navpad"), vh = window.innerHeight, vw = window.innerWidth;
      // 右下の「動かす」：その分、下のボタンの列を左によせる
      const nr = np.getBoundingClientRect(), npShown = nr.width > 0 && getComputedStyle(np).display !== "none";
      const npW = npShown && nr.top < vh - 20 ? Math.max(0, vw - nr.left + 8) : 0;
      root.setProperty("--npW", npW + "px");
      // 左のパネルが開いていて下のほうまであるときは、説明のバーを その右に出す
      const cr = $("controls").getBoundingClientRect();
      root.setProperty("--lpW", (cr.width > 0 && !$("controls").classList.contains("collapsed") && cr.bottom > vh * 0.45 && vw > 760 ? cr.right + 8 : 0) + "px");
      // 下のボタンの列の、上のはし（画面の下からの高さ）
      const mr = mb.getBoundingClientRect(), mbShown = mr.height > 0 && getComputedStyle(mb).display !== "none";
      root.setProperty("--mbTop", (mbShown ? Math.max(0, vh - mr.top) : 34) + "px");
      // 説明のバー（切り口・柱をえらぶ）が出ているときは、ヒントの文をその上にずらす
      let fh = 0;
      document.querySelectorAll(".floatbar").forEach((f) => { if (!f.classList.contains("hidden")) fh = Math.max(fh, f.getBoundingClientRect().height + 10); });
      root.setProperty("--fbH", fh + "px");
    };
    const relayout = () => { if (!layoutRaf) layoutRaf = requestAnimationFrame(layoutUI); };
    S.relayout = relayout;
    window.addEventListener("resize", relayout);
    if (window.ResizeObserver) { const ro = new ResizeObserver(relayout); ["modebar", "navpad", "cutBar", "cutGuideBar", "pickBar", "selBar", "controls"].forEach((id) => $(id) && ro.observe($(id))); }
    new MutationObserver(relayout).observe(document.body, { attributes: true, attributeFilter: ["class"] });
    document.querySelectorAll(".floatbar, #controls").forEach((f) => new MutationObserver(relayout).observe(f, { attributes: true, attributeFilter: ["class"] }));
    relayout();
    // 下のボタンの列：横にスライドできるとき、はしをうすくして「まだある」ことを知らせる
    const mbEl = $("modebar");
    const mbEdge = () => {
      const more = mbEl.scrollWidth - mbEl.clientWidth > 4;
      mbEl.classList.toggle("more-left", more && mbEl.scrollLeft > 4);
      mbEl.classList.toggle("more-right", more && mbEl.scrollLeft < mbEl.scrollWidth - mbEl.clientWidth - 4);
    };
    mbEl.addEventListener("scroll", mbEdge, { passive: true });
    if (window.ResizeObserver) new ResizeObserver(mbEdge).observe(mbEl);
    // マウスのホイール（たて）でも横に動かせる
    mbEl.addEventListener("wheel", (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && mbEl.scrollWidth > mbEl.clientWidth) { mbEl.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    setTimeout(mbEdge, 300);
    // ページ全体のピンチ拡大（iPad・iPhone の Safari）を止める。模型の上のピンチは、模型のズームに使う
    ["gesturestart", "gesturechange", "gestureend"].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
    document.addEventListener("touchmove", (e) => { if (e.touches.length > 1 || (e.scale && e.scale !== 1)) e.preventDefault(); }, { passive: false });
    // ボタンをたたむ・出す（スマホは はじめから たたんでおく）。えらんだ状態は次も同じ
    const setFold = (id, cls, on, labelOn) => {
      document.body.classList.toggle(cls, on);
      $(id).textContent = on ? labelOn : "✕";
      store.set("chisou3d:" + cls, on);
      if (id === "mbFold") {
        // iPad（Safari）では、横にスライドする列の中のボタンを かくしても描き直されず、重なって残ることがある。
        //   1つずつ はっきりかくし、スライドの位置を左にもどして、列をかき直させる
        const mb = $("modebar");
        [...mb.children].forEach((c) => { if (c.id !== "mbFold") c.style.display = on ? "none" : ""; });
        mb.scrollLeft = 0;
        mb.style.display = "none"; void mb.offsetHeight; mb.style.display = "";
        if (S.relayout) { S.relayout(); setTimeout(S.relayout, 120); }
      }
    };
    const small = window.innerWidth < 600;
    setFold("mbFold", "mb-folded", store.get("chisou3d:mb-folded", small), "☰ ボタンを出す");
    // 動かすボタンは、マウスで使うとき（パソコン）だけのもの。下のバーの「🖱 パソコン用の操作」で出す・しまう
    const setPad = (folded) => { document.body.classList.toggle("np-folded", folded); $("qPad").classList.toggle("on", !folded); store.set("chisou3d:np-folded2", folded); };
    setPad(store.get("chisou3d:np-folded2", !window.matchMedia("(pointer: fine)").matches));
    $("mbFold").onclick = () => setFold("mbFold", "mb-folded", !document.body.classList.contains("mb-folded"), "☰ ボタンを出す");
    $("npFold").textContent = "✕";
    $("npFold").onclick = () => setPad(true);
    $("qPad").onclick = () => setPad(!document.body.classList.contains("np-folded"));
    // 右下の操作ボタン
    document.querySelectorAll("#navpad [data-pan]").forEach((b) => (b.onclick = () => nudge("pan", b.dataset.pan.split(",").map(Number))));
    document.querySelectorAll("#navpad [data-rot]").forEach((b) => (b.onclick = () => nudge("rotate", parseFloat(b.dataset.rot))));
    document.querySelectorAll("#navpad [data-zoom]").forEach((b) => (b.onclick = () => nudge("zoom", parseFloat(b.dataset.zoom))));
    document.querySelectorAll("#navpad [data-tilt]").forEach((b) => (b.onclick = () => nudge("tilt", parseFloat(b.dataset.tilt))));
    document.querySelectorAll("#navpad [data-drag]").forEach((b) => (b.onclick = () => applyDragMode(b.dataset.drag)));
    $("navHome").onclick = () => setView("tilt", true);
    applyDragMode(S.dragMode);
    $("controlsToggle").onclick = () => { $("controls").classList.toggle("collapsed"); updateViewOffset(); };
    if (window.innerWidth < 1100) $("controls").classList.add("collapsed");
    updateViewOffset();
    document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => {
      if (b.dataset.close === "section") { clearSection(); if (S.mode === "section") { $("pickBar").classList.remove("hidden"); updatePickBar(); } }
      else $(b.dataset.close).classList.add("hidden");
    }));
    $("compass").onclick = () => {
      const t = controls.target, off = camera.position.clone().sub(t);
      const r = Math.hypot(off.x, off.z);
      camera.position.set(t.x, camera.position.y, t.z + r);
    };
    $("attrMore").onclick = (e) => { e.preventDefault(); C.Help.openSources(); };
    $("sampleBadge").onclick = () => (!S.bores.length ? C.Help.openHelp(6) : alert(S.site.sample.note + "\n\n先生モードで「仮データを表示」を外すと消えます。"));

    // 断面図
    $("secUndo").onclick = () => secView && secView.undo();
    // 断面図の大きさ
    // 下のボタン（見る・断面図を作成…）がいつも見えるように、シートはボタンの下までにする（全画面のときだけ上まで）
    let mbH = 64;
    const maxSheetH = () => { const mb = $("modebar"); if (mb && mb.offsetHeight) mbH = mb.offsetHeight; return window.innerHeight - mbH - 24; };
    const setSheetH = (px, full) => {
      const h = full ? window.innerHeight : Math.max(160, Math.min(maxSheetH(), px));
      document.documentElement.style.setProperty("--sheetH", h + "px");
      document.body.classList.toggle("sheet-full", !!full);
      $("secFull").textContent = full ? "⛶ 全画面をやめる" : "⛶ 全画面";
      if (!full) store.set("chisou3d:sheetH", h);
      if (secView) secView.resize();
      updateViewOffset();
      if (S.relayout) S.relayout();
    };
    const sh0 = store.get("chisou3d:sheetH", 0);
    if (sh0) document.documentElement.style.setProperty("--sheetH", Math.min(sh0, maxSheetH()) + "px");
    window.addEventListener("resize", () => { if (document.body.classList.contains("sheet-open") && !document.body.classList.contains("sheet-full") && curH() > maxSheetH()) setSheetH(maxSheetH()); });
    const curH = () => $("sectionSheet").offsetHeight || window.innerHeight * 0.46;
    $("secBigger").onclick = () => setSheetH(curH() + window.innerHeight * 0.15);
    $("secSmaller").onclick = () => setSheetH(curH() - window.innerHeight * 0.15);
    $("secFull").onclick = () => (document.body.classList.contains("sheet-full") ? setSheetH(window.innerHeight * 0.46) : setSheetH(window.innerHeight, true));
    const grip = $("sheetGrip");
    grip.addEventListener("pointerdown", (e) => {
      grip.setPointerCapture(e.pointerId);
      const move = (ev) => setSheetH(window.innerHeight - ev.clientY);
      const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
    });
    // 断面図の範囲：A〜Bだけ／模型のはしまで
    document.querySelectorAll("#secExtentBox button").forEach((b) => (b.onclick = () => {
      S.secExtent = b.dataset.ext;
      store.set("chisou3d:secExtent", S.secExtent);
      if (S.section) openSectionSheet();
    }));
    S.secExtent = store.get("chisou3d:secExtent", "ab");
    // 大地のでき方（①〜⑥）
    const stageUI = () => {
      const on = secView && secView.stage > 0;
      $("secStage").classList.toggle("on", !!on);
      $("secStagePrev").classList.toggle("hidden", !on);
      $("secStageNext").classList.toggle("hidden", !on);
      const tl = $("secTimeline"), was = !tl.classList.contains("hidden");
      tl.classList.toggle("hidden", !on);
      if (on) {
        const list = secView.stages(), i = list.findIndex((x) => x.n === secView.stage);
        const r = $("secStageRange");
        r.max = list.length * 100; r.min = 0;
        if (!S.stageAnim) r.value = Math.round((i + (secView.stageT == null ? 1 : secView.stageT)) * 100);
        $("secStageTicks").innerHTML = list.map((x, k) => '<button type="button" data-k="' + k + '" class="' + (k === i ? "on" : "") + '"><b>' + x.text.slice(0, 1) + "</b>" + esc((x.age || "").replace(/（.*$/, "").replace("ごろ", "")) + "</button>").join("");
        $("secStageTicks").querySelectorAll("button").forEach((b) => (b.onclick = () => playStage(+b.dataset.k, +b.dataset.k + 1)));
        // 本当の時間の長さ（まっすぐな時間の物さし）：大昔がとても長く、今に近い出来事はほんの少し
        const T = Math.max(...list.map((x) => x.from || 0)) || 1;
        $("secStageBar").innerHTML = list.map((x, k) => {
          if (x.from == null) return "";
          const left = (1 - x.from / T) * 100, width = Math.max(0.4, ((x.from - x.to) / T) * 100);
          return '<i class="' + (k === i ? "on" : "") + '" style="left:' + left + "%;width:" + width + '%" title="' + esc(x.age) + '"></i>';
        }).join("") + '<span class="tl-now">今 ▶</span><span class="tl-old">◀ ' + (T >= 10000 ? Math.round(T / 10000) + "万" : T) + "年前</span>";
      }
      if (on !== was) stageLayout(!!on);
      if (on !== was && secView) secView.resize();
    };
    // 大地のでき方を見ている間は「見る用の画面」：いらない段をたたみ、シートを大きく、たての強調を自動に
    const stageLayout = (on) => {
      if (!!S.stageLayoutOn === on) return;
      S.stageLayoutOn = on;
      $("sectionSheet").classList.toggle("stage-mode", on);
      if (on) {
        S.stageSaved = { full: document.body.classList.contains("sheet-full"), h: curH(), ve: store.get("chisou3d:secVe", "auto"), hs: store.get("chisou3d:secHScale", 1) };
        setSecHScale(1); setSecVe("auto");
        if (!S.stageSaved.full) setSheetH(window.innerHeight - 40);
      } else if (S.stageSaved) {
        const sv = S.stageSaved; S.stageSaved = null;
        setSecHScale(sv.hs); setSecVe(sv.ve);
        if (sv.full) setSheetH(window.innerHeight, true); else setSheetH(sv.h);
      }
    };
    S.stageLayout = stageLayout;
    // つまみの位置 v（0〜段階の数×100）→ どの出来事の、どこまで進んだか
    const setStageV = (v) => {
      const list = secView.stages();
      v = Math.max(1, Math.min(list.length * 100, v));
      const idx = Math.min(list.length - 1, Math.floor((v - 0.001) / 100));
      secView.stage = list[idx].n;
      secView.stageT = (v - idx * 100) / 100;
      secView.draw(); stageUI();
    };
    /** from→to（段階の番号）へ、なめらかに時間を進める */
    const playStage = (fromIdx, toIdx) => {
      if (S.stageAnim) cancelAnimationFrame(S.stageAnim);
      // ③（火山灰と川のくり返し）は出来事が多いので、ゆっくり進める
      const list = secView.stages(), wt = (i) => (list[i] && list[i].n === 3 ? 6 : 1);
      const lo = Math.min(fromIdx, toIdx), hi = Math.max(fromIdx, toIdx), segs = [];
      for (let i = lo; i < hi; i++) segs.push(wt(i));
      const total = segs.reduce((a, b) => a + b, 0) || 1, dur = total * 3500, t0 = performance.now();
      const vAt = (k) => { let acc = k * total; for (let j = 0; j < segs.length; j++) { if (acc <= segs[j]) return (lo + j + acc / segs[j]) * 100; acc -= segs[j]; } return hi * 100; };
      const step = () => {
        const k = Math.min(1, (performance.now() - t0) / dur);
        S.stageAnim = k < 1 ? requestAnimationFrame(step) : 0;
        const v = fromIdx <= toIdx ? vAt(k) : vAt(1 - k);
        if (S.onStageFrame) S.onStageFrame(k);
        $("secStageRange").value = v;
        setStageV(v);
      };
      S.stageAnim = requestAnimationFrame(step);
    };
    const stageStep = (dir) => {
      const list = secView.stages().map((x) => x.n);
      let i = list.indexOf(secView.stage);
      const done = (secView.stageT == null ? 1 : secView.stageT) >= 0.999;
      if (dir > 0) { const from = done ? i + 1 : i; if (from < list.length) playStage(from, from + 1); }
      else { const to = Math.max(0, done ? i - 1 : i - 1); setStageV((to + 1) * 100); }
    };
    $("secStage").onclick = () => {
      if (!secView) return;
      if (S.hideStrata) return flashHint("⚠ 「地下の地層をかくす」がオンの間は見られません。左のパネルのチェックを外してください");
      if (S.stageAnim) { cancelAnimationFrame(S.stageAnim); S.stageAnim = 0; }
      if (secView.stage > 0) { secView.stage = 0; secView.stageT = 1; secView.draw(); stageUI(); }
      else { secView.stage = secView.stages()[0].n; secView.stageT = 0; stageUI(); playStage(0, 1); }
    };
    $("secStageRange").oninput = () => { if (S.stageAnim) { cancelAnimationFrame(S.stageAnim); S.stageAnim = 0; } setStageV(+$("secStageRange").value); };
    $("secStagePlay").onclick = () => { const n = secView.stages().length; playStage(0, n); };
    // 🎥 動画で保存：はじめから通して再生しながら、断面図（年代・説明・火山の小窓つき）を録画する
    const recBtn = $("secStageRec");
    const stopRec = () => { if (S.rec && S.rec.mr.state !== "inactive") S.rec.mr.stop(); };
    recBtn.onclick = () => {
      if (S.rec) return stopRec();
      const src = $("secCanvas");
      const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
      const type = window.MediaRecorder && types.find((x) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(x));
      if (!type || !src.captureStream) return alert("このブラウザでは動画の保存ができません。Safari・Chrome・Edge の新しい版でためしてください。");
      const W = src.width, head = Math.round(src.width * 0.09), H = src.height + head;
      const rc = document.createElement("canvas"); rc.width = W; rc.height = H + (H % 2); rc.width += W % 2;
      const g = rc.getContext("2d"), font = getComputedStyle(document.body).fontFamily;
      const drawFrame = () => {
        g.fillStyle = "#fff"; g.fillRect(0, 0, rc.width, rc.height);
        g.fillStyle = "#fffbef"; g.fillRect(0, 0, rc.width, head);
        const fs = Math.round(head * 0.26);
        g.fillStyle = "#9a5b00"; g.font = "bold " + Math.round(head * 0.42) + "px " + font; g.textAlign = "right";
        const yr = ($("secYear").textContent || "").trim(), yrW = g.measureText(yr).width;
        g.fillText(yr, W - fs, head * 0.52);
        g.textAlign = "left"; g.fillStyle = "#1f2a33"; g.font = "bold " + fs + "px " + font;
        const el = $("secStageText"), txt = el.classList.contains("hidden") ? "" : (el.querySelector(".st-text") || el).textContent;
        let ttl = "大地のでき方　" + S.site.title + "　断面" + ($("secInfo").textContent || "");
        while (ttl.length > 4 && g.measureText(ttl).width > W - yrW - fs * 2.5) ttl = ttl.slice(0, -2) + "…";
        g.fillText(ttl, fs * 0.6, fs * 1.3);
        g.font = fs * 0.9 + "px " + font;
        const maxW = W - yrW - fs * 2.5; let line = "", y = fs * 2.6;
        for (const ch of txt) { if (g.measureText(line + ch).width > maxW) { g.fillText(line, fs * 0.6, y); line = ""; y += fs * 1.1; if (y > head) break; } line += ch; }
        if (y <= head) g.fillText(line, fs * 0.6, y);
        g.drawImage(src, 0, head);
        const vc = document.querySelector("#volcanoBox:not(.hidden) canvas");
        if (vc) { const vw = W * 0.2, vh = vw * vc.height / vc.width; g.drawImage(vc, W - vw - fs, head + src.height - vh - fs * 2.4, vw, vh); g.strokeStyle = "#999"; g.strokeRect(W - vw - fs, head + src.height - vh - fs * 2.4, vw, vh); }
      };
      drawFrame();
      const mr = new MediaRecorder(rc.captureStream(30), { mimeType: type, videoBitsPerSecond: 6000000 });
      const chunks = [];
      mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      mr.onstop = () => {
        cancelAnimationFrame(S.rec.raf); S.rec = null; S.onStageFrame = null;
        recBtn.textContent = "🎥 動画で保存"; recBtn.classList.remove("on");
        const blob = new Blob(chunks, { type: type.split(";")[0] });
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
        a.download = "大地のでき方-" + S.site.title + "-" + stamp() + (type.includes("mp4") ? ".mp4" : ".webm");
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        flashHint("🎥 動画を保存しました（" + Math.round(blob.size / 1024 / 1024 * 10) / 10 + "MB）");
      };
      S.rec = { mr, raf: 0 };
      const loop = () => { drawFrame(); S.rec.raf = requestAnimationFrame(loop); };
      loop();
      mr.start(500);
      recBtn.textContent = "⏹ 録画をやめる"; recBtn.classList.add("on");
      S.onStageFrame = (k) => { if (k >= 1) { S.onStageFrame = null; setTimeout(stopRec, 1500); } };
      const n = secView.stages().length; playStage(0, n);
    };
    $("secStagePrev").onclick = () => stageStep(-1);
    $("secStageNext").onclick = () => stageStep(1);
    // 考えメモ
    // ワードのリボンのように、上のボタンをしまう／出す（断面図を大きく）
    const setRibbon = (min) => {
      $("sectionSheet").classList.toggle("ribbon-min", min);
      $("secRibbon").textContent = min ? "▼ ボタンを出す" : "▲ ボタンをしまう";
      store.set("chisou3d:secRibbonMin", min);
      if (secView) requestAnimationFrame(() => secView.resize());
    };
    $("secRibbon").onclick = () => setRibbon(!$("sectionSheet").classList.contains("ribbon-min"));
    setRibbon(!!store.get("chisou3d:secRibbonMin", false));
    $("secMemoBtn").onclick = () => { $("secMemo").classList.toggle("hidden"); if (secView) secView.resize(); };
    for (const id of ["memoName", "memoPredict", "memoResult"]) $(id).addEventListener("input", saveMemo);
    // たての強調：×1（本当の形）〜自動
    const setSecVe = (v) => {
      store.set("chisou3d:secVe", v);
      document.querySelectorAll("#secVeBox button").forEach((b) => b.classList.toggle("on", b.dataset.ve === v));
      if (v !== "auto") { $("secVEx").value = v; $("secVExV").textContent = "×" + (+v).toFixed(1).replace(/\.0$/, ""); }
      else $("secVExV").textContent = "自動";
      if (secView) { secView.veFixed = v === "auto" ? 0 : parseFloat(v); secView.draw(); if (S.applySecZoom) S.applySecZoom(); }
    };
    document.querySelectorAll("#secVeBox button").forEach((b) => (b.onclick = () => setSecVe(b.dataset.ve)));
    // たての強調のスライダー：×1〜×10を指で自由に（ボタンと同じ設定を動かす）
    $("secVEx").oninput = () => setSecVe(String(Math.round($("secVEx").value * 10) / 10));
    // 横の倍率のスライダー：1倍〜1/10（長い断面図でも、地層が太く見える）
    const setSecHScale = (n) => {
      n = Math.max(1, Math.min(10, Math.round(n * 10) / 10));
      store.set("chisou3d:secHScale", n);
      $("secHScale").value = n;
      $("secHScaleV").textContent = n === 1 ? "1倍" : "1/" + n.toFixed(1).replace(/\.0$/, "");
      if (secView) { secView.hScale = 1 / n; secView.draw(); }
    };
    $("secHScale").oninput = () => setSecHScale(parseFloat($("secHScale").value));
    $("secVPan").oninput = () => { if (secView) { secView.vpan = $("secVPan").value / 1000; secView.vshift = 0; secView.draw(); } };
    S.setSecVe = setSecVe; S.setSecHScale = setSecHScale;
    S.applySecVe = () => { setSecHScale(store.get("chisou3d:secHScale", 1)); setSecVe(store.get("chisou3d:secVe", "auto")); };
    // 横に拡大：たての強調はそのままで、断面の一部を大きく見る（「本当の形」のまま5mの目盛りが読める）
    let secZoomSel = "1";
    const setSecZoom = (v) => {
      secZoomSel = v;
      document.querySelectorAll("#secZoomBox button").forEach((b) => b.classList.toggle("on", b.dataset.z === v));
      if (!secView) return;
      secView.zoom = v === "5m" ? secView.zoomFor5m(22) : parseFloat(v);
      secView.vshift = 0;
      $("secPan").classList.toggle("hidden", secView.zoom <= 1.01);
      secView.draw();
    };
    document.querySelectorAll("#secZoomBox button").forEach((b) => (b.onclick = () => setSecZoom(b.dataset.z)));
    $("secPan").oninput = () => { if (secView) { secView.pan = $("secPan").value / 1000; secView.draw(); } };
    // マウスのホイール（横スクロール・Shift＋ホイール）でも左右に動かせる
    $("secCanvas").addEventListener("wheel", (e) => {
      if (!secView || (secView.zoom <= 1.01 && !secView._vclip)) return;
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
      if (!dx && e.deltaY) {
        // ふつうのホイール：上下に動かす（たての幅がせまいとき）
        e.preventDefault();
        if (secView._vclip) {
          secView.vpan = Math.max(0, Math.min(1, (secView.vpan || 0) + e.deltaY / 1500));
          $("secVPan").value = Math.round(secView.vpan * 1000);
        } else secView.vshift = (secView.vshift || 0) - e.deltaY / 40;
        secView.draw();
        return;
      }
      if (!dx || secView.zoom <= 1.01) return;
      e.preventDefault();
      secView.pan = Math.max(0, Math.min(1, secView.pan + dx / 1500 / secView.zoom));
      $("secPan").value = Math.round(secView.pan * 1000);
      secView.draw();
    }, { passive: false });
    S.applySecZoom = () => setSecZoom(secZoomSel);
    $("secRedo").onclick = () => { clearSection(); setMode("section"); };
    $("secShowBores").onchange = () => { if (secView) { secView.showBores = $("secShowBores").checked; secView.draw(); } $("secBores").classList.toggle("dim", !$("secShowBores").checked); };
    $("secClear").onclick = () => { if (secView && confirm("かいた予想の線を全部消しますか？（柱や地層は消えません）")) secView.clear(); };
    $("secShowModel").parentElement.addEventListener("click", () => {
      if (S.hideStrata) flashHint("⚠ 「地下の地層をかくす」がオンの間は答え合わせできません。左のパネルのチェックを外してください");
    });
    S.secShowOthers = false; // 開くたびに「えらんだ柱状図だけ」から始める
    $("secOnlyChosen").onchange = () => { S.secShowOthers = $("secOnlyChosen").checked; openSectionSheet(); };
    $("secNames").onchange = () => { if (secView) { secView.showNames = $("secNames").checked; secView.draw(); } };
    $("secConnect").onchange = () => { if (secView) { secView.connect = $("secConnect").checked; secView.draw(); } };
    $("secShowModel").onchange = () => { if (secView) { secView.showModel = $("secShowModel").checked; secView.draw(); } };
    // 模型を切る（3Dだけ）
    $("cutFlip").onclick = () => {
      S.sectionFlip = !S.sectionFlip;
      applySectionClip();
      buildSectionRibbon();
      const t = controls.target, off = camera.position.clone().sub(t);
      camera.position.set(t.x - off.x, camera.position.y, t.z - off.z);
    };
    $("cutSheet").onclick = () => {
      // 切ったまま、断面図（2D）モードへ
      S.mode = "section";
      document.querySelectorAll("#modebar button[data-mode]").forEach((b) => b.classList.toggle("active", b.dataset.mode === "section"));
      $("cutBar").classList.add("hidden");
      if (S.cutBlank) { buildWalls(); buildSectionRibbon(); }
      S.sectionPts = S.section.pts.slice();
      openSectionSheet();
      setHint("");
    };
    const setCutOpt = (k, id) => { $(id).checked = S[k]; $(id).onchange = () => { S[k] = $(id).checked; store.set("chisou3d:" + k, S[k]); buildSectionRibbon(); }; };
    setCutOpt("cutNoData", "cutNoData");
    setCutOpt("cutReal", "cutReal");
    S.cutBlank = store.get("chisou3d:cutBlank", false);
    $("cutBlank").checked = S.cutBlank;
    $("cutBlank").onchange = () => { S.cutBlank = $("cutBlank").checked; store.set("chisou3d:cutBlank", S.cutBlank); buildWalls(); buildSectionRibbon(); };
    $("cutPrint").onclick = printCut;
    $("cutRedo").onclick = () => { clearSection(); S.sectionPts = []; updateMarkers(); $("cutGuideBar").classList.remove("hidden"); syncCutGuideUI(); buildCutGuide(); setHint(modeHint()); };
    // 切る線（赤いガイド）の向き・位置・切る
    $("cutAng").oninput = () => { S.cutGuide.ang = (+$("cutAng").value * Math.PI) / 180; syncCutGuideUI(); buildCutGuide(); };
    $("cutOff").oninput = () => { S.cutGuide.off = (+$("cutOff").value / 100) * S.site.half; syncCutGuideUI(); buildCutGuide(); };
    $("cutGo").onclick = () => { const e = cutGuideEnds(); if (e) makeSection(e); };
    $("cutGuideEnd").onclick = () => setMode("view");
    $("cutEnd").onclick = () => setMode("view");
    // 柱をえらんで断面
    $("pickUndo").onclick = () => { S.sectionPts.pop(); updatePickBar(); };
    $("pickClear").onclick = () => { S.sectionPts = []; updatePickBar(); };
    $("pickOk").onclick = () => {
      if (S.sectionPts.length < 2) return;
      const pts = S.sectionPts.slice();
      $("pickBar").classList.add("hidden");
      S.lastPickIds = pts.filter((q) => q.boreId).map((q) => q.boreId); // 子ども用リンクで「えらんだ柱だけ」に使う
      makeSection(pts.slice());
    };
    $("secFlip").onclick = () => {
      S.sectionFlip = !S.sectionFlip;
      applySectionClip();
      buildSectionRibbon();
      if (secView) { secView.reversed = S.sectionFlip; secView.draw(); }
      // カメラも反対側へ
      const t = controls.target, off = camera.position.clone().sub(t);
      camera.position.set(t.x - off.x, camera.position.y, t.z - off.z);
    };
    $("secSave").onclick = saveSectionImage;

    // メモ
    const colors = ["#ffd54f", "#ff9eb5", "#a5e3a0", "#9fd3ff"];
    colors.forEach((c, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.style.background = c;
      if (i === 0) b.classList.add("active");
      b.onclick = () => { S.noteColor = c; $("noteColors").querySelectorAll("button").forEach((x) => x.classList.toggle("active", x === b)); };
      $("noteColors").appendChild(b);
    });
    // 写真つきメモ：写真は小さくしてから保存する（長い辺 900px）
    let notePhotoData = null;
    $("notePhoto").onchange = () => {
      const f = $("notePhoto").files[0];
      notePhotoData = null; $("notePhotoPrev").innerHTML = "";
      if (!f) return;
      const img = new Image(), url = URL.createObjectURL(f);
      img.onload = () => {
        const k = Math.min(1, 900 / Math.max(img.width, img.height)), cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        notePhotoData = cv.toDataURL("image/jpeg", 0.72);
        $("notePhotoPrev").innerHTML = '<img src="' + notePhotoData + '" alt="">';
        URL.revokeObjectURL(url);
      };
      img.src = url;
    };
    $("noteDialog").addEventListener("close", () => {
      if ($("noteDialog").returnValue !== "ok" || !noteTarget) { if (S.placeMark) { S.placeMark = false; setMode("view"); } return; }
      const text = $("noteText").value.trim() || (noteKind === "home" ? "わたしの家" : "");
      if (!text) return;
      const author = $("noteAuthor").value.trim();
      store.set("chisou3d:author", author);
      const nt = { id: "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), x: noteTarget.x, z: noteTarget.z, text, author, color: S.noteColor, time: Date.now() };
      if (isMarkKind(noteKind)) { nt.kind = noteKind; nt.author = ""; nt.text = text.replace(/\s+/g, " ").slice(0, 30); }
      if (noteKind === "home") S.notes = S.notes.filter((n) => n.kind !== "home"); // 自分の家は1つだけ（置き直すと前のは消える）
      if (notePhotoData) nt.photo = notePhotoData;
      S.notes.push(nt);
      store.set(key("notes"), S.notes);
      if (nt.photo && JSON.stringify(store.get(key("notes"), [])).indexOf(nt.id) < 0) {
        // 端末の保存場所がいっぱい：写真なしで保存し直す
        delete nt.photo; store.set(key("notes"), S.notes);
        alert("この端末の保存場所がいっぱいで、写真を保存できませんでした。メモの文字だけ保存しました。（「メモを書き出す」で保存してから古いメモを消すと、あきができます）");
      }
      buildNotes();
      if (isMarkKind(nt.kind)) { showMark(nt); flashHint((nt.kind === "home" ? "🏠 自分の家の印を置きました" : "📍 目印を置きました") + "。ここで写真や気づきメモをつけられます"); }
      if (S.placeMark) { S.placeMark = false; setMode("view"); }
    });
    $("btnNotesList").onclick = showNotesList;
    $("btnMarkAdd").onclick = startMarkPlace;
    $("btnMarkList").onclick = showMarkList;
    $("btnMarkPub").onclick = exportPubFile;
    $("btnShot").onclick = () => { renderer.render(scene, camera); download("土地模型-" + stamp() + ".png", renderer.domElement.toDataURL("image/png")); };

    // ボーリング入力
    $("bAddRow").onclick = () => addLogRow();
    $("bDelete").onclick = deleteBore;
    $("boreDialog").addEventListener("close", () => { if ($("boreDialog").returnValue === "ok") saveBoreDialog(); });

    // 書き出し・読み込み
    $("btnExport").onclick = () => openIO("export");
    $("btnImport").onclick = () => openIO("import");
    $("ioDownload").onclick = () => download("chisou3d-" + S.site.id + "-" + stamp() + ".json", $("ioText").value);
    $("ioLoad").onclick = () => doImport($("ioText").value);
    const file = document.createElement("input");
    file.type = "file";
    file.accept = ".json,application/json";
    file.onchange = async () => { if (file.files[0]) $("ioText").value = await file.files[0].text(); };
    const fbtn = document.createElement("button");
    fbtn.type = "button";
    fbtn.textContent = "ファイルを選ぶ";
    fbtn.onclick = () => file.click();
    $("ioLoad").before(fbtn);
    fbtn.classList.add("io-file");
    $("ioDialog").addEventListener("close", () => {});
    const origOpen = openIO;
    openIO = function (m) { origOpen(m); fbtn.classList.toggle("hidden", m !== "import"); };

    buildLegend();
  }

  // テスト・デバッグ用
  // ================= 先生→子ども：設定つきリンク ／ 子ども→先生：Googleフォームで送る =================
  const b64u = {
    enc: (bytes) => { let t = ""; for (const b of bytes) t += String.fromCharCode(b); return btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); },
    dec: (str) => { const t = atob(str.replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(t, (c) => c.charCodeAt(0)); },
  };
  async function packState(obj) {
    const raw = new TextEncoder().encode(JSON.stringify(obj));
    if (window.CompressionStream) {
      try {
        const buf = await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
        return "z" + b64u.enc(new Uint8Array(buf));
      } catch (e) { /* ちぢめられないときは そのまま */ }
    }
    return "j" + b64u.enc(raw);
  }
  async function unpackState(str) {
    const kind = str[0], bytes = b64u.dec(str.slice(1));
    let raw = bytes;
    if (kind === "z") raw = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    return JSON.parse(new TextDecoder().decode(raw));
  }
  async function readShared() {
    const m = location.hash.match(/[#&]k=([A-Za-z0-9_-]+)/);
    const k = m ? m[1] : presetK;
    if (!k) return null;
    try { return await unpackState(k); } catch (e) { console.warn("リンクを読めませんでした", e); S.sharedBroken = true; return null; }
  }
  const R1 = (v) => Math.round(v * 10) / 10;
  /** 予想の線を短くする（近すぎる点を省いて、0.1m単位に） */
  function packStrokes(strokes) {
    return strokes.map((st) => {
      const out = [];
      let last = null;
      const minGap = Math.max(2, (S.section ? S.section.length : 500) / 400);
      st.pts.forEach((p, i) => {
        if (!last || i === st.pts.length - 1 || Math.hypot(p[0] - last[0], (p[1] - last[1]) * 5) > minGap) { out.push([Math.round(p[0]), R1(p[1])]); last = p; }
      });
      return { c: st.color, p: out };
    });
  }
  /** いまの見え方を、リンクに入れる形にまとめる */
  function captureState(o) {
    o = o || {};
    const st = { v: 1, site: S.site.id, r: S.site.half, map: S.mapType, relief: S.relief,
      cam: [camera.position.x, camera.position.y, camera.position.z, controls.target.x, controls.target.y, controls.target.z].map(Math.round) };
    if (S.section) {
      st.mode = S.mode === "cut" ? "cut" : "section";
      st.pts = S.section.pts.map((p) => [Math.round(p.x), Math.round(p.z)].concat(p.boreId ? [p.boreId] : []));
      if (S.sectionFlip) st.flip = 1;
      st.ve = store.get("chisou3d:secVe", "auto");
      const hs = store.get("chisou3d:secHScale", 1); if (hs !== 1) st.hs = hs;
      if (S.secExtent === "full") st.ext = "full";
      if ($("secConnect").checked) st.conn = 1;
      if ($("secShowModel").checked) st.model = 1;
      if (!$("secNames").checked) st.nonames = 1;
    }
    if (S.hiddenBores.size) st.hid = [...S.hiddenBores];
    if (Object.keys(S.boreMarks).length) st.marks = S.boreMarks;
    if (S.peel) { st.peel = [...S.peeled]; st.pm = S.peelMode; }
    if (S.showRivers) st.riv = 1;
    if (S.showRails) st.rail = 1;
    if (!S.showBores) st.nob = 1; // 柱状図をかくしている
    if (S.labelK !== 0.8) st.lk = S.labelK;
    if (!S.declutter) st.nodc = 1;
    if (S.wallBlank) st.wb = 1; // まわりの側面の地層をかくす
    const nk = Object.assign({}, S.nicks || {}, S.nicksShared || {}); if (Object.keys(nk).length) st.nk = nk; // 柱状図につけた名前
    st.hst = S.hideStrata ? 1 : 0; // 地下の地層をかくす（はじめはかくす）
    if (S.showYato) st.yato = 1;
    if (S.alignBores) st.al = 1;
    if (!S.pattern) st.nopat = 1;
    const cb = o.cb || S.colorBy; if (cb && cb !== "layer") st.cb = cb; // 柱の色（ざっくり＝つぶの大きさの仲間）
    if (cb === "custom") st.grp = groupsCfg(); // 先生の仲間分けも、いっしょに送る
    const gcol = S.grainColorsShared || (store.get("chisou3d:useMyColors", false) ? store.get("chisou3d:grainColors", {}) : {}); if (Object.keys(gcol).length) st.gcol = gcol; // 先生が変えた、つぶの大きさの色
    if (!S.showThick) st.nothick = 1; // 層の厚さを出さない（子どもに計算させるとき）
    if (!S.straw) st.nostraw = 1; else if (S.strawScale !== 5) st.ss = S.strawScale; // ストローの長さ
    if (o.bd && o.bd.length) st.bd = o.bd; // 柱状図のデータそのもの（公開版にない柱）
    // 先生がつけた目印だけ（子どもの目印・自分の家は、リンクに入れない）
    const pubIds = new Set(((C.PUB_NOTES && C.PUB_NOTES[S.site.id]) || []).map((n) => n.id)); // 公開版に入っている目印は、リンクに入れなくても出る
    const mk = S.kid || o.noMk ? [] : S.notes.filter((n) => n.kind === "mark" && !(o.kid && pubIds.has(n.id))).map((n) => Object.assign({ id: n.id, x: Math.round(n.x), z: Math.round(n.z), text: n.text }, n.memo && !o.noMemo ? { memo: n.memo } : {}));
    if (mk.length) st.mk = mk; // 先生がつけた目印（名前と場所。写真は公開版に入れたものだけ出る）
    const cs = customSiteDef(); if (cs) st.cs = cs; // 画面で作った場所
    if (o.tonly && o.tonly.length) { st.tonly = o.tonly; if (S.onlyOn) st.ton = 1; } // 先生どうし：えらんだ柱（受け取った側で足し合わせる）
    if (S.gapHide) { st.gh = S.gapHide; if (S.gapModel) st.gm = 1; }
    if (S.ve !== (S.site.defaultExaggeration || 3)) st.vz = S.ve;
    if (S.opacity < 1) st.op = S.opacity;
    if (S.hazards && S.hazards.length) st.hz = S.hazards.join(",");
    if (S.showBasin) st.basin = 1;
    if (S.boreNames && S.boreNames !== "name") st.bn = S.boreNames;
    if (o.only && o.only.length) st.only = o.only;
    if (o.ui && o.ui.length) st.ui = o.ui;
    if (o.strokes && secView && secView.strokes.length) st.strokes = packStrokes(secView.strokes);
    if (o.memo) st.memo = { name: $("memoName").value, predict: $("memoPredict").value, result: $("memoResult").value };
    if (o.kid) st.kid = o.kid;
    if (o.form && S.formCfg) st.form = S.formCfg;
    if (o.lang) st.lang = o.lang; // 🌐 英語の画面で配る
    if (o.kmaps) st.kmaps = o.kmaps;
    if (o.krel) st.krel = o.krel;
    if (o.map) st.map = o.map;
    if (o.relief) st.relief = o.relief;
    return compactState(st);
  }
  // ---------- リンクを短くする（QRコードを読みやすくする） ----------
  //  ・柱のid（ngic-715230302 など）は、この場所の資料の「何番目か」の数字にする（どの端末でも同じ順）
  //  ・つけた名前は、見せる柱のぶんだけ送る
  //  ・学校から近い順の番号（①②…）は送らずに、受け取った側で同じようにつけ直す（an）
  function boreIdx() {
    if (!S.boreIdxMap) { S.boreIdxMap = new Map(); (S.site.boreholes || []).forEach((b, i) => { if (b && b.id && !S.boreIdxMap.has(b.id)) S.boreIdxMap.set(b.id, i); }); }
    return S.boreIdxMap;
  }
  const encId = (id) => { const i = boreIdx().get(id); return i == null ? id : i; };
  const decId = (v) => typeof v === "number" ? ((S.site.boreholes || [])[v] || {}).id : v;
  const byDist = (ids) => { const pos = new Map((S.allBores || S.bores).map((b) => [b.id, Math.hypot(b.x, b.z)])); return ids.slice().sort((a, b) => (pos.has(a) ? pos.get(a) : 1e9) - (pos.has(b) ? pos.get(b) : 1e9)); };
  function compactState(st) {
    const list = st.only || st.tonly;
    if (st.nk) {
      let nk = st.nk;
      if (st.only) { const keep = new Set(st.only); nk = Object.fromEntries(Object.entries(nk).filter(([k]) => keep.has(k))); }
      // 番号（①②…）が、学校から近い順そのままなら、番号は送らない
      if (list && list.length) {
        const ord = byDist(list);
        const same = ord.every((id, i) => { const m = (nk[id] || "").match(NUM_SPLIT); return m && m[1] === circled(i + 1); });
        const numOutside = Object.entries(nk).some(([k, v]) => !list.includes(k) && NUM_RE.test(v));
        if (same && !numOutside) { st.an = 1; nk = Object.fromEntries(Object.entries(nk).map(([k, v]) => [k, v.replace(NUM_RE, "").trim()]).filter(([, v]) => v)); }
      }
      const arr = Object.entries(nk).map(([k, v]) => [encId(k), v]);
      if (arr.length) st.nk = arr; else delete st.nk;
    }
    for (const f of ["only", "tonly", "hid"]) if (Array.isArray(st[f])) st[f] = st[f].map(encId);
    if (st.marks && typeof st.marks === "object") st.marks = Object.entries(st.marks).map(([k, v]) => [encId(k), v]);
    const encL = (arr, list) => arr.map((k) => { const i = list.indexOf(k); return i < 0 ? k : i; });
    if (Array.isArray(st.ui)) st.ui = encL(st.ui, UI_KEYS);
    // 子ども用：目印は [x, z, 名前, メモ] だけにする（idはいらない）
    if (st.kid && Array.isArray(st.mk)) st.mk = st.mk.map((m) => m.memo ? [m.x, m.z, m.text, m.memo] : [m.x, m.z, m.text]);
    if (Array.isArray(st.kmaps)) st.kmaps = encL(st.kmaps, Object.keys(C.MAP_TYPES));
    if (Array.isArray(st.krel)) st.krel = encL(st.krel, Object.keys(RELIEF));
    return st;
  }
  // 子どもの画面の部品の名前（リンクでは この並びの番号で送る。並びは変えずに、うしろに足していくこと）
  const UI_KEYS = ["panel", "ps:地図", "ps:範囲（中心からの半径）", "ps:凹凸の見せ方", "ps:地層の色（凡例）", "ps:地面をすきとおらせる", "ps:防災の情報を重ねる", "ps:高さを強調", "ps:地層をはがす", "ps:見る向き",
    "ck:chkAutoNum", "ck:chkLift", "ck:chkRiver", "ck:chkRail", "ck:chkYato", "ck:chkBasin", "ck:chkLabels", "ck:chkAutoMarks", "ck:chkNotes", "ck:chkHide", "ck:chkBores", "ck:chkPattern", "ck:chkWallBlank", "ck:chkRing", "ck:chkDeclutter", "ck:chkGapModel",
    "ck:onlyBores", "ck:gapBores", "ck:alignBores", "mb:view", "mb:section", "mb:cut", "mb:qRiver", "mb:qRail", "mb:qYato", "help", "sources", "mb:note", "navpad", "sh:secStage", "sh:secMemoBtn", "sh:secSave",
    "mb:pick", "mb:qLift", "mb:qNames", "mb:qBores", "mb:qPad", "ps:ボーリングの柱の色分け"];
  function expandState(st) {
    for (const f of ["only", "tonly", "hid"]) if (Array.isArray(st[f])) st[f] = st[f].map(decId).filter(Boolean);
    const decL = (arr, list) => arr.map((v) => typeof v === "number" ? list[v] : v).filter(Boolean);
    if (Array.isArray(st.ui)) st.ui = decL(st.ui, UI_KEYS);
    if (Array.isArray(st.mk)) st.mk = st.mk.map((m, i) => Array.isArray(m) ? Object.assign({ id: "km" + i, x: m[0], z: m[1], text: String(m[2] || "") }, m[3] ? { memo: String(m[3]) } : {}) : m);
    if (Array.isArray(st.kmaps)) st.kmaps = decL(st.kmaps, Object.keys(C.MAP_TYPES));
    if (Array.isArray(st.krel)) st.krel = decL(st.krel, Object.keys(RELIEF));
    if (Array.isArray(st.marks)) { const o = {}; for (const [k, v] of st.marks) { const id = decId(k); if (id) o[id] = v; } st.marks = o; }
    if (Array.isArray(st.nk)) { const o = {}; for (const [k, v] of st.nk) { const id = decId(k); if (id && typeof v === "string") o[id] = v; } st.nk = o; }
    if (st.an && (st.only || st.tonly)) {
      const nk = st.nk && typeof st.nk === "object" ? st.nk : {};
      byDist(st.only || st.tonly).forEach((id, i) => { const rest = String(nk[id] || "").trim(); nk[id] = circled(i + 1) + (rest ? " " + rest : ""); });
      st.nk = nk;
    }
    return st;
  }
  const setChk = (id, v) => { const el = $(id); if (el && el.checked !== !!v) { el.checked = !!v; el.dispatchEvent(new Event("change")); } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** リンクの中身を、画面にあてはめる */
  /** 子どもの画面：地図の種類・凹凸の見せ方の中から、先生がえらんだものだけを出す */
  function limitKidChoices(km, kr) {
    if (Array.isArray(km) && km.length) {
      const ok = new Set(km);
      $("mapSelect").querySelectorAll("option").forEach((o) => { if (!ok.has(o.value)) o.remove(); });
      $("mapSelect").querySelectorAll("optgroup").forEach((g) => { if (!g.children.length) g.remove(); });
    }
    if (Array.isArray(kr) && kr.length) { const ok = new Set(kr); $("reliefSelect").querySelectorAll("option").forEach((o) => { if (!ok.has(o.value)) o.remove(); }); }
  }
  async function applyShared(st) {
    st = expandState(Object.assign({}, st));
    if (st.form) S.formCfg = st.form; // 子どもの画面にも送り先を
    if (st.gcol && typeof st.gcol === "object") {
      const ok = {}; for (const [k, v] of Object.entries(st.gcol)) if (C.GRAINS[k] && /^#[0-9a-f]{6}$/i.test(v)) ok[k] = v;
      if (st.kid) S.grainColorsShared = ok; // 子ども：先生が配った色
      else if (Object.keys(ok).length && !store.get("chisou3d:gcolAsked:" + hashStr(JSON.stringify(ok)), false) && JSON.stringify(ok) !== JSON.stringify(store.get("chisou3d:useMyColors", false) ? store.get("chisou3d:grainColors", {}) : {})) {
        store.set("chisou3d:gcolAsked:" + hashStr(JSON.stringify(ok)), true); // 同じ色の設定は、1回だけたずねる
        // 先生どうし：送られた色に、勝手には変えない。たずねてから
        setTimeout(() => {
          if (!confirm("送られてきたリンクには、柱の色の設定（ストローの色に合わせた色など）が入っています。\nこの色を、この端末でも使いますか？\n\n「キャンセル」なら、今の色のままです。（あとで 🎨色を変える で、いつでも もとの色にもどせます）")) return;
          store.set("chisou3d:grainColors", ok); store.set("chisou3d:useMyColors", true);
          buildBores(); buildLegend(); if (S.section) openSectionSheet();
        }, 1800);
      }
    }
    if (st.nk && typeof st.nk === "object") {
      // 柱状図につけた名前：子どもはこの画面の間だけ。先生は、この端末の名前に足す（同じ柱は送られた名前にする）
      const clean = {}; for (const [k, v] of Object.entries(st.nk)) if (typeof v === "string" && v.trim()) clean[k] = v.trim().slice(0, 30);
      if (st.kid) S.nicksShared = clean; else { S.nicks = Object.assign(store.get(key("boreNick"), {}), clean); store.set(key("boreNick"), S.nicks); }
    }
    if (st.kid) {
      S.kid = st.kid;
      document.querySelectorAll(".teacher-switch, #teacherTools").forEach((e) => e.classList.add("hidden"));
      if (st.kid.lock) {
        S.answerLocked = true;
        $("secShowModel").disabled = true;
        $("secShowModel").parentElement.dataset.tip = "先生が答え合わせを止めています";
        $("secStage").disabled = true;
      }
      applyKidFixed();
    }
    if (st.ui) applyKidUi(st.ui);
    if (st.kid) limitKidChoices(st.kmaps, st.krel);
    if (st.only) {
      // 先生がえらんだ柱だけを見せる（模型の地層の推定は、全部の柱からのまま）
      S.kidOnly = true; S.onlySel = new Set(st.only); S.onlyOn = true; S.showOnly = S.onlySel;
      $("onlyBoresBox").classList.add("kid-hide");
      applyShowOnlyList(); updateOnlyBoresUI();
    }
    if (st.vz) { $("veRange").value = st.vz; $("veRange").dispatchEvent(new Event("input")); }
    if (st.op) { $("opacityRange").value = st.op; $("opacityRange").dispatchEvent(new Event("input")); }
    if (st.hz) await setHazards(String(st.hz).split(",").filter((k) => C.HAZARDS[k]));
    if (st.basin) setChk("chkBasin", 1);
    if ((st.bn || st.nobn) && S.setBoreNames) S.setBoreNames(st.bn || "dot");
    if (st.map && st.map !== S.mapType) await setMap(st.map);
    if (st.relief && st.relief !== S.relief) setRelief(st.relief);
    setChk("chkRiver", st.riv);
    setChk("chkRail", st.rail);
    setChk("chkBores", !st.nob);
    setChk("chkDeclutter", !st.nodc);
    if ((st.lk || 0.8) !== S.labelK) { $("labelSize").value = String(st.lk || 0.8); $("labelSize").dispatchEvent(new Event("change")); }
    setChk("chkWallBlank", st.wb);
    if (!$("chkYato").parentElement.classList.contains("hidden")) setChk("chkYato", st.yato);
    if (st.hst != null) setChk("chkHide", st.hst);
    if (!!st.al !== S.alignBores) S.setAlign(!!st.al);
    if (!st.nopat !== S.pattern) S.setPattern(!st.nopat);
    if (st.mk && st.mk.length) {
      if (st.kid) S.extraMarks = st.mk; // 子ども：この画面の間だけ
      else { for (const m of st.mk) if (!S.notes.some((n) => n.id === m.id)) S.notes.push(Object.assign({ kind: "mark", color: "#ffffff", time: Date.now() }, m)); store.set(key("notes"), S.notes); }
      buildNotes();
    }
    S.showThick = !st.nothick;
    S.straw = !st.nostraw; S.strawScale = st.ss || 5;
    if (st.grp && st.grp.g) S.groupsShared = st.grp; // 送られてきた仲間分け（この画面の間だけ使う）
    if (S.sharedBoresAdded) setTimeout(() => flashHint("👥 共有された柱状図 " + S.sharedBoresAdded + " 本を、この端末の資料に足しました"), 2600);
    if (st.tonly) {
      // 先生どうしの共有：えらんだ柱を、もともとえらんでいた柱に足し合わせる
      const known = new Set((S.allBores || S.bores).map((b) => b.id)), before = S.onlySel ? S.onlySel.size : 0;
      if (S.recall && S.onlySel && S.onlySel.size) pushSelHist([...S.onlySel]); // 今の分は「前にえらんだ柱」に残す
      const sel = new Set([...(S.recall ? [] : S.onlySel || []), ...st.tonly.filter((id) => known.has(id))]);
      S.onlySel = sel.size ? sel : null;
      S.onlyOn = !!S.onlySel && (!!st.ton || S.onlyOn);
      S.showOnly = S.onlyOn ? S.onlySel : null;
      saveSel();
      applyShowOnlyList(); updateOnlyBoresUI();
      setTimeout(() => flashHint(S.recall ? "🗂 保存した画面を呼び出しました（えらんだ柱：" + (S.onlySel ? S.onlySel.size : 0) + "本。前の柱は「↩️ 前にえらんだ柱」から もどせます）"
        : "👥 共有された柱 " + st.tonly.length + " 本を足しました（えらんだ柱：" + before + "本 → " + (S.onlySel ? S.onlySel.size : 0) + "本）"), 1200);
    }
    if ((st.cb || "layer") !== S.colorBy || st.grp) { $("colorBySelect").value = st.cb || "layer"; $("colorBySelect").dispatchEvent(new Event("change")); }
    if ((st.gh || 0) !== S.gapHide || !!st.gm !== S.gapModel) S.setGap(st.gh || 0, !!st.gm);
    if (st.marks) { S.boreMarks = Object.assign({}, st.marks); }
    S.hiddenBores = new Set(st.hid || []);
    if (st.pm) S.peelMode = st.pm;
    setPeeled(new Set(st.peel || []));
    updatePeelLabel();
    buildAll();
    if (st.hs && S.setSecHScale) S.setSecHScale(+st.hs);
    if (st.ve && S.setSecVe) S.setSecVe(String(st.ve));
    if (st.ext) { const b = document.querySelector('#secExtentBox [data-ext="' + st.ext + '"]'); if (b) b.click(); }
    if (st.pts && st.pts.length >= 2) {
      setMode(st.mode === "cut" ? "cut" : "section");
      const pts = st.pts.map((a) => ({ x: a[0], z: a[1], boreId: a[2] }));
      S.sectionPts = pts.slice();
      makeSection(pts.slice());
      if (st.flip) $(st.mode === "cut" ? "cutFlip" : "secFlip").click();
      if (st.mode !== "cut") {
        await wait(250);
        setChk("secConnect", st.conn);
        if (!S.answerLocked) setChk("secShowModel", st.model);
        setChk("secNames", !st.nonames);
        if (st.strokes && secView) {
          secView.strokes = st.strokes.map((k) => ({ color: k.c, pts: k.p }));
          secView.draw();
        }
        if (st.memo) {
          $("memoName").value = st.memo.name || ""; $("memoPredict").value = st.memo.predict || ""; $("memoResult").value = st.memo.result || "";
          $("secMemo").classList.remove("hidden"); secView && secView.resize();
        }
      }
    }
    if (st.cam) {
      camera.position.set(st.cam[0], st.cam[1], st.cam[2]);
      controls.target.set(st.cam[3], st.cam[4], st.cam[5]);
      controls.update();
    }
    if (st.memo && st.memo.name) flashHint("📮 " + st.memo.name + " さんが送った予想です");
    else if (st.kid) flashHint("🔗 先生が準備した画面から始まります");
  }
  function baseUrl() { const u = new URL(location.href); u.hash = ""; return u.href; }

  /** 送り先のGoogleフォーム：「事前入力したURL」から、どの質問に何を入れるかを読みとる */
  function parseFormUrl(url) {
    let u;
    try { u = new URL(url.trim()); } catch (e) { return null; }
    if (!/docs\.google\.com$/.test(u.hostname) || !/\/forms\//.test(u.pathname)) return null;
    const f = {};
    for (const [k, v] of u.searchParams) {
      if (!/^entry\.\d+$/.test(k)) continue;
      const t = v.trim().toUpperCase();
      if (/NAME|なまえ|名前/.test(t)) f.name = k; else if (/PREDICT|予想/.test(t)) f.predict = k; else if (/RESULT|分か/.test(t)) f.result = k; else if (/LINK|リンク/.test(t)) f.link = k;
    }
    if (!f.link) return null;
    return { url: u.origin + u.pathname.replace(/\/(formResponse|viewform)$/, "") + "/viewform", f };
  }
  async function sendToTeacher() {
    const cfg = S.formCfg;
    if (!cfg) return alert("送り先がまだ決まっていません。先生に聞いてください。");
    if (!$("memoName").value.trim()) { $("secMemo").classList.remove("hidden"); secView && secView.resize(); $("memoName").focus(); return flashHint("📝 名前・班を書いてから送ってね"); }
    saveMemo();
    const st = captureState({ strokes: true, memo: true });
    const link = baseUrl() + "#k=" + (await packState(st));
    const u = new URL(cfg.url);
    u.searchParams.set("usp", "pp_url");
    if (cfg.f.name) u.searchParams.set(cfg.f.name, $("memoName").value);
    if (cfg.f.predict) u.searchParams.set(cfg.f.predict, $("memoPredict").value);
    if (cfg.f.result) u.searchParams.set(cfg.f.result, $("memoResult").value);
    u.searchParams.set(cfg.f.link, link);
    window.open(u.href, "_blank");
    flashHint("📮 フォームが開きます。いちばん下の「送信」をおしてね");
  }
  async function openShareDialog() {
    if (S.fillKidStart) S.fillKidStart();
    S.formCfg = S.formCfg || store.get("chisou3d:formCfg", null);
    $("shareFormUrl").value = S.formCfg ? S.formCfg.src || "" : "";
    $("shareFormState").textContent = S.formCfg ? "✅ 送り先のフォームが決まっています" : "（まだ決まっていません。下の手順でフォームを作って、URLをはりつけてください）";
    $("shareOut").value = "";
    $("shareFileNote").classList.toggle("hidden", location.protocol !== "file:");
    buildShareUi();
    renderShareHist();
    $("shareDialog").showModal();
    await makeKidLink();
  }
  /** 前に配った画面（この端末に残す）：同じリンクは1つにまとめ、新しい順に20個まで */
  // ---------- 🗂 保存した画面：先生に共有した・子どもに配ったリンクを、名前つきで残して いつでも呼び出す ----------
  //  この端末に残す（ファイルに書き出して、ほかの端末や消えたときの控えにもできる）
  const libList = () => store.get("chisou3d:linkLib", []);
  const libSave = (l) => store.set("chisou3d:linkLib", l.slice(0, 100));
  function libAdd(e) {
    if (!e.link) return false;
    const all = libList(), old = all.find((x) => x.link === e.link);
    if (old) { if (e.title) old.title = e.title; old.t = Date.now(); libSave([old].concat(all.filter((x) => x !== old))); return true; }
    all.unshift(Object.assign({ id: "L" + Date.now().toString(36), t: Date.now(), site: S.site.title }, e)); libSave(all); return true;
  }
  function showLib() {
    const all = libList(), d2 = (n) => String(n).padStart(2, "0");
    const when = (t) => { const d = new Date(t); return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate() + " " + d2(d.getHours()) + ":" + d2(d.getMinutes()); };
    openDetail('<div id="libBox"><h3>🗂 保存した画面</h3><p class="hint">先生に共有した画面・子どもに配った画面です（新しい順）。<b>「呼び出す」</b>で、そのときの柱・地図・向き・断面にもどります。今えらんでいる柱は「↩️ 前にえらんだ柱」に残ります。</p>' +
      (all.length ? all.map((e, i) => '<div class="libitem"><div><b>' + esc(e.title || "名前なし") + "</b><small>" + (e.kind === "kid" ? "🔗 子どもに配った" : "👥 先生に共有") + "・" + when(e.t) + (e.n ? "・柱 " + e.n + "本" : "") + (e.site && e.site !== S.site.title ? "・" + esc(e.site) : "") + "</small></div>" +
        '<div class="libbtns"><button type="button" class="primary" data-l="open" data-i="' + i + '">' + (e.kind === "kid" ? "子どもの画面で見る" : "呼び出す") + '</button><button type="button" data-l="copy" data-i="' + i + '">📋 コピー</button><button type="button" data-l="qr" data-i="' + i + '">🖨 QR</button><button type="button" data-l="name" data-i="' + i + '">✏️ 名前</button><button type="button" data-l="del" data-i="' + i + '" title="一覧から消す">✕</button></div></div>').join("")
        : "<p>まだありません。先生モードの「👥 先生に共有する」で「💾 保存しておく」を押すと、ここに入ります。</p>") +
      '<div class="actions"><button type="button" id="libExport">💾 ファイルに書き出す（控え）</button><button type="button" id="libImport">📂 ファイルから読み込む</button></div></div>');
    $("libBox").onclick = async (ev) => {
      const b = ev.target.closest("button[data-l]"); if (!b) return;
      const list = libList(), e = list[+b.dataset.i]; if (!e) return;
      if (b.dataset.l === "open") {
        if (e.kind === "kid") { window.open(e.link + "&try=1", "_blank"); return; }
        if (!confirm("「" + (e.title || "保存した画面") + "」を呼び出しますか？\n今えらんでいる柱は「↩️ 前にえらんだ柱」に残るので、あとでもどせます。")) return;
        saveResume && saveResume();
        location.href = e.link + "&rep=1"; setTimeout(() => location.reload(), 60);
      }
      if (b.dataset.l === "copy") { try { await navigator.clipboard.writeText(e.link); } catch (er) { prompt("このリンクをコピーしてください", e.link); } flashHint("📋 「" + e.title + "」のリンクをコピーしました"); }
      if (b.dataset.l === "qr") { if (e.link.length > QR_MAX) { alert("データが多いので、QRコードにはできません。リンクをコピーして送ってください。"); return; } const w = window.open("", "_blank"); if (w) { w.document.write(qrSheetHtml(e.link, e.title)); w.document.close(); } }
      if (b.dataset.l === "name") { const nm = prompt("名前", e.title || ""); if (nm != null) { e.title = nm.trim().slice(0, 40) || e.title; libSave(list); showLib(); } }
      if (b.dataset.l === "del") { if (confirm("「" + e.title + "」を一覧から消しますか？")) { list.splice(+b.dataset.i, 1); libSave(list); showLib(); } }
    };
    $("libExport").onclick = () => download("保存した画面-" + stamp() + ".json", JSON.stringify({ type: "chisou3d-links", v: 1, items: libList() }, null, 1), "application/json");
    $("libImport").onclick = () => {
      const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".json,application/json"; inp.style.display = "none"; document.body.appendChild(inp);
      inp.onchange = async () => {
        const f = inp.files[0]; inp.remove(); if (!f) return;
        try {
          const d = JSON.parse(await f.text()); if (!d || d.type !== "chisou3d-links" || !Array.isArray(d.items)) throw new Error();
          const all = libList(), have = new Set(all.map((x) => x.link)); let n = 0;
          for (const it of d.items) if (it && typeof it.link === "string" && /^https?:\/\//.test(it.link) && !have.has(it.link)) { all.push({ id: String(it.id || "L" + n), t: +it.t || Date.now(), kind: it.kind === "kid" ? "kid" : "teacher", title: String(it.title || "").slice(0, 40), link: it.link, n: +it.n || 0, site: String(it.site || "").slice(0, 60) }); n++; }
          all.sort((a, b) => b.t - a.t); libSave(all); showLib(); flashHint("📂 " + n + "件を読み込みました");
        } catch (er) { alert("「保存した画面」のファイルではないようです。"); }
      };
      inp.click();
    };
  }
  function rememberShare(how) {
    const link = $("shareOut").value; if (!link) return;
    const title = $("shareTitle").value.trim() || S.site.title;
    const list = store.get("chisou3d:shareHist", []).filter((h) => h.link !== link);
    const d = new Date();
    list.unshift({ title, link, how, date: (d.getMonth() + 1) + "/" + d.getDate() + " " + d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0") });
    store.set("chisou3d:shareHist", list.slice(0, 20));
    renderShareHist();
    libAdd({ kind: "kid", title, link, n: S.onlySel ? S.onlySel.size : 0 });
  }
  function renderShareHist() {
    const list = store.get("chisou3d:shareHist", []), box = $("shareHist");
    $("shareHistBox").classList.toggle("hidden", !list.length);
    box.innerHTML = list.map((h, i) => '<div class="shhist"><span><b>' + esc(h.title) + '</b><small>' + esc(h.date) + "（" + esc(h.how) + '）</small></span>' +
      '<button type="button" data-i="' + i + '" data-a="copy">📋 コピー</button><button type="button" data-i="' + i + '" data-a="qr">🖨 QR</button><button type="button" data-i="' + i + '" data-a="del" title="一覧から消す">✕</button></div>').join("");
    box.onclick = async (e) => {
      const b = e.target.closest("button[data-a]"); if (!b) return;
      const all = store.get("chisou3d:shareHist", []), h = all[+b.dataset.i]; if (!h) return;
      if (b.dataset.a === "copy") { try { await navigator.clipboard.writeText(h.link); } catch (er) { prompt("このリンクをコピーしてください", h.link); } flashHint("📋 「" + h.title + "」のリンクをコピーしました"); }
      if (b.dataset.a === "qr") { const w = window.open("", "_blank"); if (w) { w.document.write(qrSheetHtml(h.link, h.title)); w.document.close(); } }
      if (b.dataset.a === "del") { all.splice(+b.dataset.i, 1); store.set("chisou3d:shareHist", all); renderShareHist(); }
    };
  }
  /** 子どもの画面で「出す・出さない」をえらべるもの（キー → 画面の部品） */
  // 子どもの画面には いつも出さないもの（先生が配る前に決めることなので）
  const KID_NEVER = ["学習の道具", "その他"], KID_LEGEND_ONLY = "ボーリングの柱の色分け";
  const secTitle = (sec) => { const h = sec.querySelector("h2"); return h ? (h.dataset.t || (h.dataset.t = [...h.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim())) : ""; };
  const PANEL_NO = { "地図": "① 地図の種類", "範囲（中心からの半径）": "② 範囲（半径）", "防災の情報を重ねる": "③ 防災の情報を重ねる", "高さを強調": "④ 高さを強調", "地面をすきとおらせる": "⑤ 地面をすきとおらせる", "地層をはがす": "⑤ 地層をはがす" };
  // ---------- よく使ったボタン：この端末の中だけで、ボタンの名前と回数だけを数える（どこにも送らない） ----------
  function usageName(el) {
    if (el.closest("#navpad")) return "🖱 動かすボタン（パソコン用）";
    if (el.tagName === "SELECT") {
      const sec = el.closest("section"), h = sec && sec.querySelector("h2");
      const lab = el.closest("label") || el.parentElement;
      return ((h && h.textContent.trim()) || (lab && lab.textContent.trim().split(/\s/)[0]) || el.id) + "：" + (el.selectedOptions[0] ? el.selectedOptions[0].text : el.value);
    }
    if (el.type === "checkbox") { const lb = el.closest("label"); return (lb ? lb.textContent : el.id).replace(/（[^）]*）/g, "").replace(/\s+/g, " ").trim() + (el.checked ? "（つけた）" : "（外した）"); }
    return el.textContent.replace(/\s+/g, " ").replace(/ ?[▸▾]$/, "").trim().slice(0, 40);
  }
  function countUse(el) {
    const n = usageName(el); if (!n || el.closest("#usageBox")) return;
    const u = store.get("chisou3d:usage", {}); u[n] = (u[n] || 0) + 1; store.set("chisou3d:usage", u);
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("button, summary"); if (b) countUse(b); }, true);
  document.addEventListener("change", (e) => { const el = e.target; if (el.matches && el.matches("select, input[type=checkbox]")) countUse(el); }, true);
  function showUsage() {
    const u = store.get("chisou3d:usage", {}), rows = Object.entries(u).sort((a, b) => b[1] - a[1]);
    openDetail('<div id="usageBox"><h3>📊 よく使ったボタン</h3><p class="hint">この端末で押した回数です（多い順）。回数はこの端末の中だけにあり、どこにも送りません。だれが押したかも残しません。</p>' +
      (rows.length ? "<table><tr><th>ボタン</th><th>回数</th></tr>" + rows.slice(0, 60).map(([k, v]) => "<tr><td>" + esc(k) + "</td><td>" + v + "</td></tr>").join("") + "</table>" : "<p>まだ記録がありません。</p>") +
      '<div class="actions"><button type="button" id="usageReset">数えなおす（0にもどす）</button></div></div>');
    $("usageReset").onclick = () => { if (!confirm("押した回数を0にもどしますか？")) return; store.set("chisou3d:usage", {}); showUsage(); };
  }
  function kidUiTargets() {
    const out = [];
    const add = (group, key, label, els) => { if (els.length) out.push({ group, key, label: label.replace(/\s+/g, " ").trim(), els }); };
    const G1 = "左のパネル：子どもが操作できるもの", G6 = "⑥ 地面（地図）の表示の切りかえ（1つずつ。上のボタンで全部まとめて）";
    add(G1, "panel", "☰ パネル全体（外すと、パネルのボタンごと出ません）", [$("controls")]);
    const checks = [];
    document.querySelectorAll("#controls .panel-body > section").forEach((sec) => {
      if (sec.classList.contains("checks")) { checks.push(sec); return; }
      const t = secTitle(sec);
      if (!t || KID_NEVER.includes(t) || t === KID_LEGEND_ONLY) return;
      add(G1, "ps:" + t, PANEL_NO[t] || t, [sec]);
    });
    for (const sec of checks) {
      sec.querySelectorAll("label").forEach((lb) => { const i = lb.querySelector("input"); if (i && i.id) add(G6, "ck:" + i.id, lb.textContent, [lb]); });
      add(G6, "ck:onlyBores", "📍 表示する柱をえらぶ", [$("onlyBoresBox")]);
      add(G6, "ck:gapBores", "ずれの大きい柱をかくす（5m／10m）", [$("gapBox")]);
      add(G6, "ck:alignBores", "柱の高さ（資料の高さ／今の地面にそろえる）", [$("alignBox")]);
    }
    document.querySelectorAll("#modebar > button").forEach((b) => {
      if (b.id === "mbFold" || b.id === "qPad" || b.classList.contains("teacher-only")) return;
      add("下のボタン", "mb:" + (b.dataset.mode || b.id), b.textContent, [b]);
    });
    add("右上・右下", "help", "？ 使い方", [$("btnHelp")]);
    add("右上・右下", "sources", "📚 根拠", [$("btnSources")]);
    add("下のボタン", "mb:note", "📝 メモ・目印（メニューの くわしい設定）", [$("menuNote")]);
    add("右上・右下", "navpad", "🖱 パソコン用の操作（動かすボタン）", [$("navpad"), $("qPad")]);
    add("断面図の中", "sh:secStage", "🎬 大地のでき方", [$("secStage").parentElement]);
    add("断面図の中", "sh:secMemoBtn", "📝 考えメモ", [$("secMemoBtn")]);
    add("断面図の中", "sh:secSave", "📷 保存", [$("secSave")]);
    return out;
  }
  /** 子どもの画面：学習の道具・その他は出さない。柱の色分けは、色の見本（凡例）だけ残す。ほかの場所へも行けない */
  function applyKidFixed() {
    document.querySelectorAll("#controls .panel-body > section").forEach((sec) => {
      const t = secTitle(sec);
      if (KID_NEVER.includes(t)) sec.classList.add("kid-hide");
      if (t === KID_LEGEND_ONLY) {
        sec.classList.add("kid-hide"); // 柱の色の見本は「地層の色（凡例）」にある
      }
    });
    // お試し（先生が「子どもの画面をためす」で開いたとき）だけ、先生の画面にもどるボタンを出す
    if (/[#&]try=1/.test(location.hash) && !$("tryBar")) {
      const bar = document.createElement("div");
      bar.id = "tryBar";
      bar.innerHTML = '<span>👀 お試し中（子どもの画面）</span><button type="button">✕ お試しを終了する</button>';
      bar.querySelector("button").onclick = () => {
        window.close(); // 新しいタブで開いていれば、とじて先生の画面にもどる
        setTimeout(() => { location.hash = ""; location.reload(); }, 300); // とじられないときは、この画面を先生用にもどす
      };
      document.body.appendChild(bar);
    }
    if (S.relayout) S.relayout();
  }
  function applyKidUi(hide) {
    const set = new Set(hide);
    for (const t of kidUiTargets()) if (set.has(t.key)) t.els.forEach((e) => e.classList.add("kid-hide"));
    if (S.relayout) S.relayout();
  }
  function buildShareUi() {
    const saved = new Set(store.get("chisou3d:kidUiHide", []));
    let html = "", grp = "";
    const tg = kidUiTargets(), order = [...new Set(tg.map((t) => t.group))];
    for (const t of order.flatMap((g) => tg.filter((x) => x.group === g))) {
      if (t.group !== grp) { html += (grp ? "</div>" : "") + '<div class="ui-group"><b>' + esc(t.group) + '</b><span class="grpbtn"><button type="button" data-grp-all="1">全部出す</button><button type="button" data-grp-all="0">全部かくす</button></span>'; grp = t.group; }
      html += '<label class="toggle"><input type="checkbox" data-ui="' + esc(t.key) + '"' + (saved.has(t.key) ? "" : " checked") + "> " + esc(t.label) + "</label>";
    }
    $("shareUi").innerHTML = html + (grp ? "</div>" : "");
    const boxes = () => $("shareUi").querySelectorAll("[data-ui]");
    const save = () => store.set("chisou3d:kidUiHide", [...boxes()].filter((c) => !c.checked).map((c) => c.dataset.ui));
    boxes().forEach((c) => (c.onchange = save));
    $("shareUi").onclick = (e) => {
      const b = e.target.closest("[data-grp-all]"); if (!b) return;
      b.closest(".ui-group").querySelectorAll("[data-ui]").forEach((c) => (c.checked = b.dataset.grpAll === "1"));
      save(); $("shareUi").dispatchEvent(new Event("change", { bubbles: true }));
    };
    $("shareUiAll").onclick = () => { boxes().forEach((c) => (c.checked = true)); save(); };
    $("shareUiMin").onclick = () => {
      const keep = /^(mb:view|mb:qNames|help|navpad|ps:地層の色（凡例）)$/;
      boxes().forEach((c) => (c.checked = keep.test(c.dataset.ui))); save();
    };
    const ids = S.lastPickIds || [], shown = S.onlySel ? S.onlySel.size : 0;
    $("shareBoresPicked").disabled = ids.length < 1;
    $("sharePickedN").textContent = ids.length ? "（" + ids.length + "本）" : "（まだえらんでいません）";
    $("shareBoresShown").disabled = !shown;
    $("shareShownN").textContent = shown ? "（" + shown + "本）" : "（今は全部を表示中）";
    document.querySelector('[name="shareBores"][value="' + (shown ? "shown" : "all") + '"]').checked = true;
    $("shareQrBox").classList.add("hidden");
    if (!$("shareTitle").value) $("shareTitle").value = store.get("chisou3d:shareTitle", "");
  }
  /** QRコードをかく（読みやすいよう、まわりに白いすきまをとる） */
  function drawQr(canvas, text) {
    const q = qrcode(0, text.length > 300 ? "L" : "M");
    q.addData(text); q.make();
    const n = q.getModuleCount(), cell = Math.max(3, Math.floor(560 / (n + 8))), size = (n + 8) * cell;
    canvas.width = canvas.height = size;
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size); g.fillStyle = "#000";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + 4) * cell, (r + 4) * cell, cell, cell);
    return canvas;
  }
  function showQr(link) {
    const title = $("shareTitle").value.trim() || S.site.title;
    S.qrLink = link;
    $("shareQrBox").classList.remove("hidden");
    $("shareQrTitle").textContent = title;
    const ok = link.length <= QR_MAX;
    $("shareQr").classList.toggle("hidden", !ok); $("shareQrPrint").disabled = $("shareQrSave").disabled = !ok;
    if (ok) drawQr($("shareQr"), link);
  }

  function qrSheetHtml(link, title) {
    const cv = drawQr(document.createElement("canvas"), link);
    return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>body{font-family:"BIZ UDPGothic",sans-serif;text-align:center;margin:18mm}h1{font-size:26px}img{width:120mm;height:120mm;image-rendering:pixelated}p{font-size:15px}@media print{button{display:none}}</style></head><body>' +
      "<h1>" + esc(title) + "</h1><img src=\"" + cv.toDataURL("image/png") + "\"><p>タブレットのカメラで読みとってね（3D土地模型）</p><button onclick=\"print()\">🖨 印刷する</button></body></html>";
  }
  // ---------- 入り口・各場所のURLとQRコード ----------
  const PUBLIC_BASE = "https://ibt0ne1122.github.io/chisou3d/";
  /** 公開しているフォルダのURL（公開版の app.html から開いていればその場所、ちがえば公開先） */
  function publicBase() {
    if (/^https?:$/.test(location.protocol) && /\/app\.html$/.test(location.pathname)) return location.href.replace(/[?#].*$/, "").replace(/app\.html$/, "");
    return PUBLIC_BASE;
  }
  function qrTargets() {
    const b = publicBase(), list = [{ v: "home", title: "入り口（場所えらび）", url: b }];
    for (const it of C.SITE_LIST) list.push({ v: it.id, title: it.title, url: b + "app.html?site=" + encodeURIComponent(it.id) });
    for (const c of customSites) list.push({ v: c.id, title: c.name + "のまわり（この端末で作った場所）", url: b + "app.html?site=" + encodeURIComponent(c.id), local: true });
    return list;
  }
  function openQrDialog() {
    const sel = $("qrTarget"), list = qrTargets();
    sel.innerHTML = list.map((t) => '<option value="' + esc(t.v) + '">' + esc(t.title) + "</option>").join("");
    sel.value = list.some((t) => t.v === S.site.id) ? S.site.id : "home";
    const draw = () => {
      const t = list.find((x) => x.v === sel.value) || list[0];
      drawQr($("qrCanvas"), t.url);
      $("qrTitle").textContent = t.v === "home" ? "3D土地模型（入り口）" : t.title;
      $("qrUrl").textContent = $("qrUrl").href = t.url;
      $("qrNote").textContent = t.local ? "⚠ この場所は、この端末のブラウザの中だけにあります。ほかのタブレットで読みとっても開けません（Claudeに頼んで公開版に入れると、どの端末でも開けます）。" : "";
      S.qrNow = t;
    };
    sel.onchange = draw;
    draw();
    $("qrDialog").showModal();
  }
  function initQr() {
    $("btnHome").href = publicBase();
    $("btnQr").onclick = openQrDialog;
    $("qrCopy").onclick = async () => { try { await navigator.clipboard.writeText(S.qrNow.url); flashHint("🔗 URLをコピーしました"); } catch (e) { prompt("このURLをコピーしてください", S.qrNow.url); } };
    $("qrSave").onclick = () => download("QRコード-" + $("qrTitle").textContent + ".png", $("qrCanvas").toDataURL("image/png"));
    $("qrPrint").onclick = () => { const w = window.open("", "_blank"); if (w) { w.document.write(qrSheetHtml(S.qrNow.url, $("qrTitle").textContent)); w.document.close(); } };
    // 新しい場所のダイアログ：柱状図あつめ（ブックマークレット）
    const holder = $("nsBmHolder");
    if (holder && C.NGIC_BOOKMARKLET) {
      const a = document.createElement("a");
      a.href = C.NGIC_BOOKMARKLET; a.className = "bmlink"; a.textContent = "📥 柱状図あつめ";
      a.onclick = (e) => { e.preventDefault(); flashHint("このボタンは、お気に入りバーにドラッグして使います"); };
      const cp = document.createElement("button");
      cp.type = "button"; cp.textContent = "📋 コピー";
      cp.onclick = async () => { try { await navigator.clipboard.writeText(C.NGIC_BOOKMARKLET); cp.textContent = "コピーしました。お気に入りのURL欄に貼り付けてください"; } catch (e) { prompt("これをコピーして、お気に入りのURLに貼り付けてください", C.NGIC_BOOKMARKLET); } };
      holder.append(a, " ", cp);
    }
  }
  function presetId() { const d = new Date(); return "p" + d.getFullYear() % 100 + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + Math.random().toString(36).slice(2, 5); }
  async function makeKidLink() {
    const hide = [...$("shareUi").querySelectorAll("[data-ui]")].filter((c) => !c.checked).map((c) => c.dataset.ui);
    const bsel = document.querySelector('[name="shareBores"]:checked').value;
    const only = bsel === "picked" ? (S.lastPickIds || []) : bsel === "shown" && S.onlySel ? [...S.onlySel] : null;
    store.set("chisou3d:shareTitle", $("shareTitle").value.trim());
    // 子どもに見せる柱のうち、この端末で読み込んだ柱は、データそのものもリンクに入れる（子どもの端末にはないので）
    const bd = linkBoreData(only);
    // 子どもがえらべる地図・凹凸の見せ方（チェックしたものだけ）と、はじめに出すもの
    const km = [...$("shareMaps").querySelectorAll("input:checked")].map((c) => c.value), kr = [...$("shareReliefs").querySelectorAll("input:checked")].map((c) => c.value);
    const st = captureState({ strokes: $("shareStrokes").checked, kid: { lock: $("shareLock").checked ? 1 : 0 }, form: true, ui: hide, only, cb: $("shareColorBy").value || null, bd,
      noMk: !$("shareMk").checked, noMemo: !$("shareMkMemo").checked, lang: $("shareEn").checked ? "en" : "",
      kmaps: km.length && km.length < Object.keys(C.MAP_TYPES).length ? km : null, krel: kr.length && kr.length < Object.keys(RELIEF).length ? kr : null, map: $("shareMap").value, relief: $("shareRelief").value });
    S.shareK = await packState(st);
    $("shareOut").value = baseUrl() + "#k=" + S.shareK;
    showQr($("shareOut").value);
    const len = $("shareOut").value.length;
    S.shareParts = (() => { // リンクの中で長いもの（QRが細かいとき、何を減らせばよいかの目安）
      const NAME = { mk: "先生の目印（名前・メモ）", nk: "柱につけた名前", only: "見せる柱", ui: "子どもが操作できるもの", strokes: "予想の線", form: "送り先（フォーム）", bd: "柱状図のデータ", pts: "断面の線", grp: "仲間分け", marks: "柱の色の印", hid: "かくした柱", cs: "画面で作った場所" };
      return Object.keys(st).filter((k) => NAME[k]).map((k) => [NAME[k], JSON.stringify(st[k]).length]).sort((a, b) => b[1] - a[1]).filter((x) => x[1] > 40).slice(0, 3);
    })();
    $("shareLenNote").textContent = len > QR_MAX ? "⚠ 柱状図のデータ（" + bd.length + "本）が多いので、QRコードにできません。リンクをコピーして配るか、下の「入り口のページにも出す」で短いQRにしてください。見せる柱をしぼると短くなります。" : len > 900 ? "⚠ 中身が多いのでQRコードが細かくなっています（" + len + "文字）。読みにくいときは、印刷を大きくするか、下の「入り口のページにも出す」で短いQRにしてください。" + (S.shareParts.length ? "長いもの：" + S.shareParts.map((x) => x[0]).join("・") + "（これを減らすと短くなります）" : "") : "";
    const pubN = new Set(((C.PUB_NOTES && C.PUB_NOTES[S.site.id]) || []).map((n) => n.id)), pubB = (C.PUB_BORE_PHOTOS && C.PUB_BORE_PHOTOS[S.site.id]) || {};
    const np = S.notes.filter((n) => n.photo && !pubN.has(n.id)).length + Object.keys(store.get(key("borePhotos"), {})).filter((k) => !pubB[k]).length;
    $("sharePhotoNote").classList.toggle("hidden", !np);
    $("sharePhotoNote").innerHTML = np ? "📷 この端末でつけた写真 " + np + " 枚は、まだ公開版に入っていないので、<b>子どもの画面には出ません</b>（目印の名前と場所は出ます）。「📝 メモ一覧」→「📤 写真・目印を子どもに配る」でファイルにして、管理している先生（Claude）に送ると、子どもの画面にも写真が出ます。" : "";
    $("shareBoresNow").textContent = "（" + document.querySelector('[name="shareBores"]:checked').parentElement.textContent.replace(/「.*?」で/, "").trim() + "）";
    // 入り口ページに登録する文
    S.sharePid = S.sharePid || presetId();
    const title = $("shareTitle").value.trim() || S.site.title;
    $("sharePresetOut").value = '  { id: "' + S.sharePid + '", title: ' + JSON.stringify(title) + ', site: "' + S.site.id + '", k: "' + S.shareK + '" },';
    const u = new URL(baseUrl()); u.search = "?p=" + S.sharePid; u.pathname = u.pathname.replace(/[^/]*$/, "app.html");
    $("sharePresetUrl").textContent = u.href;
  }
  function initShare() {
    S.formCfg = store.get("chisou3d:formCfg", null);
    $("btnShare").onclick = openShareDialog;
    $("shareMake").onclick = makeKidLink;
    // 子どもの画面の「地図の種類」「凹凸の見せ方」：先生がえらぶ（はじめは いまの設定のまま）
    { // チェックの一覧（はじめは全部チェック＝今までどおり全部えらべる）
      const kc = (box, list) => { $(box).innerHTML = list.map(([k, n]) => '<label class="toggle"><input type="checkbox" value="' + k + '" checked> ' + esc(n) + "</label>").join(""); };
      kc("shareMaps", Object.keys(C.MAP_TYPES).map((k) => [k, C.MAP_TYPES[k].name]));
      kc("shareReliefs", Object.keys(RELIEF).map((k) => [k, RELIEF[k]]));
      // 「はじめに出す」は、チェックしたものの中から（いまの設定がチェックされていれば、それ）
      const fillStart = () => {
        for (const [box, sel, cur, names] of [["shareMaps", "shareMap", S.mapType, (k) => C.MAP_TYPES[k].name], ["shareReliefs", "shareRelief", S.relief, (k) => RELIEF[k]]]) {
          const on = [...$(box).querySelectorAll("input:checked")].map((c) => c.value), el = $(sel), keep = el.value;
          el.innerHTML = ""; on.forEach((k) => el.add(new Option(names(k) + (k === cur ? "（いまの設定）" : ""), k)));
          el.value = on.includes(keep) ? keep : on.includes(cur) ? cur : on[0] || "";
        }
      };
      S.fillKidStart = fillStart; fillStart();
      $("shareDialog").addEventListener("change", (e) => { if (e.target.closest("#shareMaps, #shareReliefs")) fillStart(); });
      $("shareDialog").addEventListener("click", (e) => {
        const a = e.target.closest("[data-kall], [data-knone]"); if (!a) return;
        $(a.dataset.kall || a.dataset.knone).querySelectorAll("input").forEach((c) => (c.checked = !!a.dataset.kall));
        if (a.dataset.knone) { const c = $(a.dataset.knone).querySelector("input"); if (c) c.checked = true; } // 1つは残す
        fillStart(); $("shareDialog").dispatchEvent(new Event("change"));
      });
    }
    // ①②を変えたら、リンクとQRを自動で作り直す
    let shTimer = null, shBusy = null;
    const remake = (e) => { if (e.target.closest("#shareOut, #sharePresetOut, #shareFormUrl, #shareHist")) return; clearTimeout(shTimer); shTimer = setTimeout(() => { shTimer = null; shBusy = makeKidLink(); }, 350); };
    // コピー・印刷の前に、作り直しが終わるのを待つ（古いリンクを配らないように）
    const fresh = async () => { if (shTimer) { clearTimeout(shTimer); shTimer = null; shBusy = makeKidLink(); } if (shBusy) await shBusy; if (!$("shareOut").value) await makeKidLink(); };
    $("shareDialog").addEventListener("change", remake);
    $("shareDialog").addEventListener("input", (e) => { if (e.target.id === "shareTitle") remake(e); });
    $("shareDialog").addEventListener("click", (e) => { if (e.target.closest("#shareUiAll, #shareUiMin")) remake(e); });
    // iPadのSafariは、待ったあとに開くとブロックするので、先に窓を開けてから中身を入れる
    $("shareTry").onclick = async () => { const w = window.open("", "_blank"); await fresh(); const u = $("shareOut").value + "&try=1"; if (w) w.location.href = u; else { location.href = u; location.reload(); } };
    $("shareQrSave").onclick = async () => { await fresh(); rememberShare("QR画像"); download("QRコード-" + ($("shareTitle").value.trim() || S.site.title) + ".png", $("shareQr").toDataURL("image/png")); };
    $("shareQrPrint").onclick = async () => {
      const w = window.open("", "_blank");
      await fresh();
      rememberShare("QR印刷");
      const html = qrSheetHtml(S.qrLink, $("shareTitle").value.trim() || S.site.title);
      if (w) { w.document.write(html); w.document.close(); } else download("QRコード.html", html, "text/html");
    };
    $("sharePresetCopy").onclick = async () => {
      if (!$("sharePresetOut").value) await makeKidLink();
      try { await navigator.clipboard.writeText($("sharePresetOut").value); } catch (e) { $("sharePresetOut").select(); document.execCommand("copy"); }
      flashHint("📋 登録用の文をコピーしました。GitHubの presets.js にはりつけてください");
    };
    $("sharePresetQr").onclick = async () => { if (!$("sharePresetOut").value) await makeKidLink(); showQr($("sharePresetUrl").textContent); flashHint("📱 登録したあとに使える、短いリンクのQRコードです"); };
    $("shareTitle").oninput = () => { S.sharePid = null; };
    $("shareCopy").onclick = async () => {
      await fresh();
      try { await navigator.clipboard.writeText($("shareOut").value); flashHint("📋 リンクをコピーしました"); } catch (e) { $("shareOut").select(); document.execCommand("copy"); flashHint("📋 リンクをコピーしました"); }
      rememberShare("リンク");
    };
    $("shareFormSave").onclick = () => {
      const v = $("shareFormUrl").value.trim();
      if (!v) { S.formCfg = null; store.set("chisou3d:formCfg", null); $("shareFormState").textContent = "送り先を消しました"; return; }
      const cfg = parseFormUrl(v);
      if (!cfg) { $("shareFormState").textContent = "⚠ 読みとれませんでした。フォームの「事前入力したURLを取得」で作ったURLか、LINK と書いた質問があるか確かめてください"; return; }
      cfg.src = v;
      S.formCfg = cfg; store.set("chisou3d:formCfg", cfg);
      $("shareFormState").textContent = "✅ 送り先を決めました（名前" + (cfg.f.name ? "○" : "×") + "・予想" + (cfg.f.predict ? "○" : "×") + "・分かったこと" + (cfg.f.result ? "○" : "×") + "・リンク○）";
    };
    $("secSend").onclick = sendToTeacher;
  }

  // ---------- 遠くの火山（大地のでき方③で出す。ドラッグで動かせる小さな窓） ----------
  let volEl = null, volState = null, volUserClosed = false;
  function volcanoBox(v) {
    volState = v;
    if (!v) { volUserClosed = false; if (volEl) volEl.classList.add("hidden"); return; }
    if (volUserClosed) return;
    if (!volEl) {
      volEl = document.createElement("div");
      volEl.id = "volcanoBox";
      volEl.innerHTML = '<div class="vb-head">🌋 遠くの火山 <small>（ドラッグで動かせます）</small><button type="button" class="vb-close" title="閉じる">✕</button></div><canvas width="640" height="400"></canvas><div class="vb-foot">富士山・箱根などの火山から、火山灰が風で運ばれてきた</div>';
      document.body.appendChild(volEl);
      volEl.querySelector(".vb-close").addEventListener("pointerdown", (e) => e.stopPropagation());
      volEl.querySelector(".vb-close").onclick = () => { volUserClosed = true; volEl.classList.add("hidden"); };
      const pos = store.get("chisou3d:volcanoPos", null);
      if (pos) { volEl.style.left = Math.min(pos.x, window.innerWidth - 120) + "px"; volEl.style.top = Math.min(pos.y, window.innerHeight - 80) + "px"; }
      else {
        // はじめは、断面図のシートの すぐ上（右がわ）に置く。場所がなければ左上
        const sh = $("sectionSheet").getBoundingClientRect(), h = volEl.offsetHeight || 260;
        const top = sh.top - h - 8;
        if (top >= 60) { volEl.style.right = "90px"; volEl.style.top = top + "px"; }
        else {
          // シートが大きいとき：断面図の右下（いちばん下の古い地層の上。動きの少ない所）に置く
          const cr = $("secCanvas").getBoundingClientRect();
          // 川のある側とは反対に置く（川の動きがかくれないように）
          const dd = secView && secView.data, rv = dd && dd.rivers && dd.rivers[0];
          let rf = rv ? rv.d / dd.length : 1; if (S.sectionFlip) rf = 1 - rf;
          if (rf > 0.5) volEl.style.left = cr.left + 64 + "px";
          else volEl.style.right = Math.max(8, window.innerWidth - cr.right + 56) + "px";
          volEl.style.top = Math.max(60, cr.bottom - h - 30) + "px";
        }
      }
      let drag = null;
      volEl.addEventListener("pointerdown", (e) => { const r = volEl.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; volEl.setPointerCapture(e.pointerId); e.preventDefault(); });
      volEl.addEventListener("pointermove", (e) => {
        if (!drag) return;
        const x = Math.max(0, Math.min(window.innerWidth - volEl.offsetWidth, e.clientX - drag.dx)), y = Math.max(0, Math.min(window.innerHeight - volEl.offsetHeight, e.clientY - drag.dy));
        volEl.style.left = x + "px"; volEl.style.top = y + "px"; volEl.style.right = "auto";
      });
      const end = () => { if (!drag) return; drag = null; const r = volEl.getBoundingClientRect(); store.set("chisou3d:volcanoPos", { x: Math.round(r.left), y: Math.round(r.top) }); };
      volEl.addEventListener("pointerup", end); volEl.addEventListener("pointercancel", end);
      const cv = volEl.querySelector("canvas"), ctx = cv.getContext("2d");
      const frame = () => {
        requestAnimationFrame(frame);
        if (volEl.classList.contains("hidden")) return;
        const c = performance.now() / 1000, on = volState && volState.active;
        ctx.setTransform(640 / 360, 0, 0, 400 / 220, 0, 0);
        ctx.clearRect(0, 0, 360, 220);
        const g = ctx.createLinearGradient(0, 0, 0, 220); g.addColorStop(0, "#dfeefa"); g.addColorStop(1, "#f6f1e3");
        ctx.fillStyle = g; ctx.fillRect(0, 0, 360, 220);
        // 火山
        ctx.fillStyle = "#8d6e63"; ctx.beginPath(); ctx.moveTo(40, 200); ctx.lineTo(150, 95); ctx.lineTo(180, 95); ctx.lineTo(290, 200); ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#6d4c41"; ctx.beginPath(); ctx.moveTo(150, 95); ctx.lineTo(165, 120); ctx.lineTo(180, 95); ctx.fill();
        ctx.fillStyle = "#7c9a5e"; ctx.fillRect(0, 196, 360, 24);
        if (on) {
          ctx.fillStyle = "#ff6d00"; ctx.beginPath(); ctx.moveTo(150, 96); ctx.lineTo(165, 70 - 10 * Math.abs(Math.sin(c * 5))); ctx.lineTo(180, 96); ctx.fill();
          for (let k = 0; k < 14; k++) {
            const ph = (k / 14 + c * 0.15) % 1, r = 8 + ph * 34;
            ctx.globalAlpha = 0.6 * (1 - ph); ctx.fillStyle = "#5f5f5f";
            ctx.beginPath(); ctx.arc(165 + ph * 170, 80 - ph * 55 + Math.sin(k * 1.7) * 6, r, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 1; ctx.fillStyle = "rgba(110,60,30,0.7)";
          for (let k = 0; k < 40; k++) { const ph = (k * 0.37 + c * 0.5) % 1; ctx.beginPath(); ctx.arc(200 + ((k * 53) % 150), 40 + ph * 160, 1.6, 0, Math.PI * 2); ctx.fill(); }
          ctx.fillStyle = "#8a3b12"; ctx.font = 'bold 18px "BIZ UDPGothic","Meiryo",sans-serif'; ctx.fillText("ふん火中！ 火山灰 → 風で運ばれる ➜", 12, 28);
        } else {
          ctx.fillStyle = "#5a6873"; ctx.font = 'bold 18px "BIZ UDPGothic","Meiryo",sans-serif'; ctx.fillText("いまは しずか（ふん火していない）", 12, 28);
        }
      };
      requestAnimationFrame(frame);
    }
    volEl.classList.remove("hidden");
  }

  window.__chisou = { S, setMode, makeSection, showBore, showYato, get secView() { return secView; }, get camera() { return camera; }, get scene() { return scene; }, get controls() { return controls; } };
})();
