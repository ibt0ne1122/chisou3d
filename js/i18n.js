/*
 * i18n.js — 英語の画面（子どもの画面を中心に）
 *   画面の日本語の文を、下の対応表で英語におきかえる。日本語の画面のときは何もしない（重くならない）。
 *   ・EXACT：文がまるごと同じときの訳
 *   ・PATTERNS：数字が入る文の訳
 *   ・土の名前（砂質粘土・ローム など）は、ことばを組み合わせて訳す
 *   地名・柱の名前（工事の名前）・先生や子どもが書いた文は、日本語のまま。
 */
(function () {
  const C = (window.CHISOU = window.CHISOU || {});
  const EXACT = {
    // ---- 左のパネル ----
    "地図": "Map", "地理院地図（標準）": "GSI map (standard)", "地理院地図（淡色）": "GSI map (pale)", "航空写真": "Aerial photo",
    "高さで色分け（この場所用）": "Colored by height (this area)", "色別標高図（地理院）": "Color elevation map (GSI)", "陰影起伏図": "Hillshade map",
    "地形分類（自然地形）": "Landform classification", "治水地形分類図（川が作った地形）": "Landforms made by rivers", "土地条件図": "Land condition map",
    "航空写真 1974〜1978年ごろ": "Aerial photo (around 1974–1978)", "航空写真 1961〜1969年ごろ": "Aerial photo (around 1961–1969)", "航空写真 1945〜1950年ごろ": "Aerial photo (around 1945–1950)",
    "地質図（どんな岩石・地層か）": "Geological map (rocks and layers)", "地質図＋航空写真（すけて見える）": "Geological map + aerial photo",
    "範囲（中心からの半径）": "Area (radius from the center)", "変えると地形を読み込み直します。広くするほど読み込みに時間がかかります。": "Changing this reloads the land. A larger area takes longer to load.",
    "凹凸の見せ方": "How to show the ups and downs", "地図のまま": "Map only", "高さで色分けを重ねる": "Add colors by height", "等高線を重ねる": "Add contour lines",
    "段々模型（等高線模型）": "Step model (contour model)", "影を強くする": "Stronger shadows", "高さを強調しすぎずに、色や等高線でデコボコをつかめます。": "Colors and contour lines show high and low places without stretching the height too much.",
    "地層の色（凡例）": "Layer colors (legend)", "くわしく ▸": "More ▸", "かんたんに ▴": "Simple ▴", "柱も模型も、地層の種類で色分けしています": "Columns and the model are colored by layer type",
    "柱を、つぶの大きさで色分けしています": "Columns are colored by grain size", "柱を、先生の仲間分けで色分けしています": "Columns are colored by the teacher's groups",
    "人が盛った土": "Piled-up soil", "川が運んだ土砂": "Sand and mud carried by rivers", "火山灰": "Volcanic ash", "ねんど": "Clay", "砂": "Sand", "れき": "Gravel", "泥岩": "Mudstone", "どろ": "Mud", "その他": "Others",
    "シルト": "Silt", "盛り土": "Fill (piled-up soil)",
    "模型（地面の下）の地層の色": "Layer colors of the model (underground)",
    "人が盛った土（盛土）": "Soil piled up by people (fill)", "川が運んだ土砂の層（沖積層）": "River sand and mud layer (alluvium)", "火山灰の層（関東ローム層）": "Volcanic ash layer (Kanto Loam)",
    "ねんどの層": "Clay layer", "砂の層": "Sand layer", "れきの層": "Gravel layer", "泥岩の層（土丹）": "Mudstone layer (Dotan)",
    "家や道路をつくるときに、人が運んで盛った土。": "Soil that people carried and piled up to build houses and roads.",
    "恩田川などの川が運んできた、やわらかい泥や砂。谷の底にたまっている。いちばん新しい層。": "Soft mud and sand carried by rivers like the Onda River. It lies at the bottom of valleys. It is the newest layer.",
    "富士山や箱根の火山から飛んできた火山灰がつもった赤茶色の土。丘の上をおおっている。": "Reddish-brown soil made of volcanic ash from Mt. Fuji and Hakone. It covers the tops of the hills.",
    "つぶがとても小さいねんどが、水の底でしずかにたまってできた層。": "A layer made when very small clay grains slowly settled at the bottom of water.",
    "砂がたまってできた層。貝の化石が見つかることもある。": "A layer made of piled-up sand. Shell fossils are sometimes found.",
    "丸みのある小石（れき）がたまってできた層。流れる水で運ばれた。": "A layer of rounded pebbles (gravel). They were carried by flowing water.",
    "大昔の海の底にたまった泥が、長い年月でかたまった岩。この辺りの大地の土台。": "Rock made from mud on the bottom of an ancient sea that hardened over a long time. It is the base of the land here.",
    "柄＝まじっている物（色は どの層か）": "Patterns = what is mixed in (color = which layer)", "砂がまじる": "Sand mixed in", "れきがまじる": "Gravel mixed in", "ねんど・シルトがまじる": "Clay or silt mixed in", "火山灰がまじる": "Volcanic ash mixed in",
    "2種類が交互に重なる（互層）": "Two kinds in turns (alternating layers)", "2つの柄を重ねる（例：砂・泥岩互層＝点＋横線）": "Two patterns together (e.g. sand–mudstone = dots + lines)",
    "柄がまばら＝少しまじる（〇〇混り）": "Sparse pattern = a little mixed in", "こい柄は「〇〇質」（かなりまじる）": "Dense pattern = a lot mixed in",
    "つぶが2mm以上（ゴマのつぶより大きい）": "Grains 2 mm or more (bigger than sesame seeds)", "つぶが0.06〜2mm（塩のつぶくらい）": "Grains 0.06–2 mm (like salt)",
    "つぶが0.06mm以下（かたくり粉くらい）。ねんど・シルト・泥岩もなかま": "Grains 0.06 mm or less (like starch powder). Clay, silt and mudstone are in this group.",
    "火山からふき出された物（関東ローム層）": "Material blown out of volcanoes (Kanto Loam)", "家や道路をつくるときに盛った土": "Soil piled up to build houses and roads",
    "人がつくったでできた": "Made by people", "水のはたらきでできた": "Made by water", "火山のはたらきでできた": "Made by volcanoes",
    "地面をすきとおらせる": "See through the ground", "防災の情報を重ねる": "Show disaster-risk information",
    "洪水で水につかる想定の場所（想定最大規模）": "Areas that may flood (largest expected flood)", "土砂災害警戒区域（がけ崩れ・土石流・地すべり）": "Landslide warning areas (cliff collapse, debris flow, landslide)",
    "明治期の低湿地（昔、田んぼや沼だった所）": "Old wetlands (rice fields and ponds about 130 years ago)", "自然災害伝承碑（昔の災害を伝える石碑）": "Monuments of past natural disasters",
    "いくつでも同時に重ねられます。": "You can show several at the same time.", "重なっている所は、いくつもの危険がある所です。": "Where they overlap, there are several risks.",
    "谷の底（沖積層）や急な坂と、くらべてみよう。": "Compare with valley bottoms (alluvium) and steep slopes.",
    "高さを強調": "Height exaggeration", "本当の高さは ×1。デコボコを見やすくするために高さだけ大きくしています。": "×1 is the real height. Only the height is stretched to make the ups and downs easier to see.",
    "地層をはがす": "Peel off layers", "えらぶ ▸": "Choose ▸", "とじる ▴": "Close ▴", "1つずつ": "One by one", "新しい順にまとめて": "From the newest, together",
    "チェックを外した層だけを はがします。のこした層は、下の層をはがしても もとの高さのまま（宙にういて）見えます": "Only unchecked layers are peeled off. Layers you keep stay at their height (floating) even if layers below are peeled.",
    "👁 だけ": "👁 only", "（いちばん下の土台）": "(the base at the bottom)", "地面（地図）": "Ground (map)",
    "全部の柱": "All columns", "📍 表示する柱をえらぶ": "📍 Choose columns to show", "📍 えらび直す": "📍 Choose again", "えらんだのを消す": "Clear selection", "📋 えらんだ柱の一覧": "📋 List of selected columns", "↩️ 前にえらんだ柱": "↩️ Earlier selections",
    "🔢 えらんだ柱に、学校から近い順の番号（①②…）を自動でつける": "🔢 Number the selected columns automatically (①②… from the school)",
    "柱を地上に引き出す": "Pull columns up above ground", "川を強調する": "Highlight rivers", "線路を強調する": "Highlight railways", "谷戸（やと）を表示": "Show yato (narrow valleys)",
    "流域・分水界（雨水の行き先）": "Watersheds (where rainwater goes)", "名前・目印（外すと、学校名・まわりの目印を全部かくす）": "Names and landmarks (uncheck to hide all)",
    "まわりの目印（種類をえらべます）": "Nearby landmarks (choose types)", "🚉 駅": "🚉 Stations", "🏫 学校": "🏫 Schools", "🌳 公園・緑地": "🌳 Parks", "🏛️ 公共施設": "🏛️ Public buildings",
    "🚒 消防・警察": "🚒 Fire and police", "🏥 病院": "🏥 Hospitals", "📮 郵便局": "📮 Post offices", "⛩️ 寺・神社・史跡": "⛩️ Temples, shrines, historic sites",
    "気づきメモ": "Notes", "地下の地層をかくす（予想するとき用）": "Hide underground layers (for predicting)", "⚙️ くわしい設定": "⚙️ More settings",
    "📝 メモ・目印を置く": "📝 Place a note or mark", "↩️ はじめの画面にもどす": "↩️ Back to the first screen", "ボーリングの柱（外すと、柱状図を地図から見えなくする）": "Boring columns (uncheck to hide them)",
    "柄で「まじっている物」を表示（砂＝点など）": "Show mixed materials with patterns (sand = dots)", "模型のまわり（はしの切り口）の地層をかくす": "Hide the layers on the model's edges",
    "半径の円": "Radius circle", "重なる名前は、だいじな方だけ出す（街が見やすくなる）": "Show only important names when they overlap", "名前の大きさ": "Name size", "小": "S", "中": "M", "大": "L",
    "※なぜ柱状図が飛び出ているところがあるのか": "※ Why do some columns stick out?", "資料の高さ": "Recorded height", "（今のまま）": "(as is)", "今の地面に": "Fit to the", "そろえる": "present ground",
    "資料と今の地図の高さが大きくずれた柱をかくす": "Hide columns whose height differs a lot from the map", "かくさない": "Don't hide", "5m以上": "5 m or more", "10m以上": "10 m or more",
    "地層の推定（模型）からも外す": "Also remove from the model's estimate", "付けたり外したりして、模型の地層の形を見比べられます": "Turn on and off to compare the model's layers",
    "学習の道具": "Learning tools", "🖨 断面図ワークシート": "🖨 Cross-section worksheet", "🧊 3Dプリンター用": "🧊 For 3D printer",
    "見る向き": "View", "真上から": "From above", "ななめ": "Tilted", "横から": "From the side",
    "ボーリングの柱の色分け": "Column colors", "地層の種類で（ローム層・ねんど・泥岩…）": "By layer type (loam, clay, mudstone…)", "つぶの大きさで（れき・砂・どろ・火山灰）": "By grain size (gravel, sand, mud, ash)",
    "先生の仲間分けで（自分で決める）": "By the teacher's groups", "柱の名前（🔍の名札）": "Column names (🔍 tags)", "名前とピンを出す": "Names and pins", "ピン（●）だけ出す（名前はかくす）": "Pins (●) only", "名前もピンも出さない（柱だけ）": "No names or pins",
    "📷 画面を保存": "📷 Save screen", "📝 メモ一覧": "📝 Notes list", "🏷 版：": "🏷 Version: ",
    "🌐 ことば": "🌐 Language",
    // ---- 下のバー・右上 ----
    "👆 見る": "👆 View", "✂️ 断面図を作る": "✂️ Cross-section", "🔪 模型を切る": "🔪 Cut the model", "🌊 川を強調": "🌊 Rivers", "🚃 線路を強調": "🚃 Railways", "〰 谷戸": "〰 Yato",
    "🖱 パソコン用の操作": "🖱 Mouse controls", "☰ ボタンを出す": "☰ Show buttons", "🚃 線路": "🚃 Railways", "JR線": "JR lines", "JR以外の鉄道（私鉄など）": "Other railways", "トンネル": "Tunnel",
    "北": "N", "南": "S", "使い方": "Help", "根拠": "Sources", "✋ 移動": "✋ Move", "🔄 回転": "🔄 Rotate", "🎨 標高の色 ▸": "🎨 Height colors ▸", "✕ 閉じる": "✕ Close",
    "標高（海面からの高さ）": "Elevation (height above sea level)",
    // ---- 模型を切る・断面図 ----
    "🔪 赤い線で切ります": "🔪 Cut along the red line", "向き": "Direction", "東西": "East–West", "南北": "North–South", "位置": "Position", "🔪 この線で切る": "🔪 Cut here", "✕ やめる": "✕ Cancel",
    "🔪 模型の切り口": "🔪 Cut surface", "資料のない深さを灰色に": "Gray where there is no data", "本物の柱と「推定」の表示": "Real columns and estimates", "切り口の色を消す（予想して色をぬる用）": "Remove colors from the cut (for predicting)",
    "🖨 印刷": "🖨 Print", "🔄 反対側を残す": "🔄 Keep the other side", "📊 断面図も開く": "📊 Open cross-section", "✂️ 切り直す": "✂️ Cut again",
    "📍 表示する柱をタップ": "📍 Tap columns to show", "✅ この柱だけ表示": "✅ Show only these", "全部えらぶ": "Select all", "全部はずす": "Clear all",
    "✂️ 断面に使う柱の旗か地面を、順番にタップ": "✂️ Tap column flags or the ground in order", "✂️ 断面に使う柱の旗か地面を、つなぎたい順にタップ（2か所以上）": "✂️ Tap column flags or the ground in order (2 or more)",
    "✅ 断面図をつくる": "✅ Make cross-section", "↶ 1つもどす": "↶ Undo", "やり直す": "Start over",
    "断面図": "Cross-section", "▲ ボタンをしまう": "▲ Hide buttons", "⬇ 小さく": "⬇ Smaller", "⬆ 大きく": "⬆ Larger", "⛶ 全画面": "⛶ Full screen", "範囲": "Range", "A〜Bだけ": "A–B only", "模型のはしまで": "To the model's edges",
    "たての強調": "Vertical exaggeration", "×1 本当の形": "×1 real shape", "自動": "Auto", "横に拡大": "Zoom sideways", "なし": "None", "🔍 5mが見える": "🔍 See 5 m", "横の倍率": "Horizontal scale", "1倍": "×1", "上下": "Up/down",
    "予想をかく：": "Draw your prediction:", "↶ 線を1つ消す": "↶ Erase one line", "線を全部消す": "Erase all lines", "柱と柱をつなぐ": "Connect the columns", "模型の地層を見る（答え合わせ）": "See the model's layers (check answer)",
    "反対側から見る": "View from the other side", "🎬 大地のでき方": "🎬 How the land formed", "📝 考えメモ": "📝 Thinking notes", "📷 保存": "📷 Save", "わかっているボーリングを表示": "Show known borings", "柱の名前": "Column names",
    "選んだ柱状図以外も表示": "Also show other nearby columns", "✂️ 線を引き直す": "✂️ Draw the line again", "⏳ 時間の流れ": "⏳ Time", "▶ はじめから通して見る": "▶ Play from the beginning", "🎥 動画で保存": "🎥 Save as video",
    "つまみを右へ動かすと、少しずつ時代が進みます（左ほど大昔・右ほど今）": "Move the slider right to go forward in time (left = long ago, right = now)", "本当の時間の長さ": "Real length of time",
    "名前・班": "Name / group", "① 予想とその理由（どの柱のどの層を手がかりにした？）": "① My prediction and reason (which layer of which column did I use?)", "② 答え合わせで分かったこと（予想と同じ所・ちがった所）": "② What I learned (same as / different from my prediction)",
    "📮 先生に送る": "📮 Send to teacher", "「📷 保存」で、断面図と一緒にこのメモも画像になります。": "“📷 Save” makes an image with the cross-section and these notes.",
    // ---- 柱状図の説明 ----
    "📍 えらんだ柱に入れる": "📍 Add to selection", "✅ えらんだ柱に入っています（押すと外す）": "✅ Selected (tap to remove)", "深さ(m)": "Depth (m)", "土の名前・N値": "Soil name / N value", "✂ストロー": "✂ Straw",
    "📷 この場所の写真": "📷 Photo of this place", "⭐ お気に入り（色で目立たせる）": "⭐ Favorite (highlight with color)", "元の資料を開く ↗": "Open the original record ↗", "🔎 なぜ地面の下を調べたの？": "🔎 Why did they check underground?",
    "まだ写真はありません。どんな場所かが分かる写真をつけましょう。": "No photo yet. Add a photo that shows what this place is like.", "📷 この場所の写真をつける": "📷 Add a photo", "📷 写真をかえる": "📷 Change photo",
    "📝 記録カードをつくる": "📝 Make a record card", "🎯 近づいて見る": "🎯 Zoom in", "✂️ ここを通る断面": "✂️ Cross-section through here", "✂️ ストローで作る長さを柱の横に出す": "✂️ Show straw lengths next to the column",
    "赤": "Red", "黄": "Yellow", "緑": "Green", "むらさき": "Purple", "全部もどす": "Reset all", "ストローの縮尺": "Straw scale",
    "つけた写真は、この端末の中だけに残ります。": "The photo stays only on this device.",
    // ---- メモ・目印 ----
    "📝 気づきメモ": "📝 Note", "📍 目印": "📍 Mark", "🏠 自分の家": "🏠 My home", "気づいたこと・考えたこと": "What I noticed / thought", "名前・班（なくてもよい）": "Name / group (optional)",
    "📷 写真（なくてもよい：その場所の写真・地層の写真など）": "📷 Photo (optional)", "やめる": "Cancel", "置く": "Place", "閉じる": "Close", "とじる": "Close", "保存": "Save",
    "🏠 自分の家の印は、": "🏠 Your home mark is ", "この端末の中だけ": "only on this device", "にあります。先生やほかの人には送られません。": ". It is not sent to the teacher or anyone else.",
    // ---- お知らせ ----
    "👀 お試し中（子どもの画面）": "👀 Trial (students' screen)", "✕ お試しを終了する": "✕ End trial",
    "↩️ 前回の続きの画面で開きました": "↩️ Opened where you left off", "（はじめの画面にするときは ☰ → ⚙️ くわしい設定）": "(To start fresh: ☰ → ⚙️ More settings)",
    "📝 メモを置きたい場所をタップ": "📝 Tap where you want to place a note",
    "🔪 赤い線の所で模型を切ります。向き・位置を動かすか、模型をタップして線を動かしてから「この線で切る」": "🔪 The model is cut at the red line. Move the direction/position or tap the model, then press “Cut here”.",
    "✂️ 断面図を作る：柱の旗か地面を、つなぎたい順に2か所以上タップ →「✅ 断面図をつくる」": "✂️ Cross-section: tap column flags or the ground in order (2 or more) → “✅ Make cross-section”",
    "✂️ えらび終わったら「✅ 断面図をつくる」（3か所以上えらぶと、その順に折れ線でつなぎます）": "✂️ When done, press “✅ Make cross-section” (3 or more points are joined in order)",
    // ---- ヒント（ボタンの説明） ----
    "赤いほうが北です。押すと、北が上になる向きにもどします": "Red points north. Tap to turn north up.", "使い方の説明を開きます": "Open the help", "この模型が何をもとに作られているか（根拠・出典）を見ます": "See what this model is based on (sources)",
    "写真つきのメモは「📝 気づきメモ」で置けます（地層の写真など）。": "Use “📝 Note” to add a note with a photo (e.g. a photo of layers).",
    "🏠 入り口（場所えらび）にもどる": "🏠 Back to the start page", "🌋 土地のでき方シミュレーター": "🌋 Land formation simulator", "🪨 柱状節理のでき方": "🪨 How columnar joints form",
    "開発中": "dev", "先生モード": "Teacher mode", "くわしく": "details", "国土地理院（地理院タイル・標高タイル）": "GSI Japan (map and elevation tiles)", "国土地理院（地図情報）": "GSI Japan (map data)",
    "出典：": "Sources: ", "／ 目印：": "/ Landmarks: ", "／ 地下の地層はボーリング資料からの推定です（": "/ Underground layers are estimated from boring records (", "）": ")", "）／ 公園など：": ") / Parks etc.: ",
    "🔍 番号で柱状図をさがす": "🔍 Find a column by number", "とぶ": "Go", "例：10（⑩）": "e.g. 10 (⑩)",
    "左に回す": "Turn left", "右に回す": "Turn right", "奥へ": "Forward", "手前へ": "Back", "左へ": "Left", "右へ": "Right", "近づく": "Closer", "はなれる": "Farther", "上から見る": "View from above", "横から見る": "View from the side", "はじめの見え方にもどす": "Reset view",
  };
  const PATTERNS = [
    [/^半径 ([\d.]+)km（([\d.]+)km四方）$/, (m) => "Radius " + m[1] + " km (" + m[2] + " km square)"],
    [/^半径 ([\d.]+)km$/, (m) => "Radius " + m[1] + " km"],
    [/^全部の柱を表示中（(\d+)本）$/, (m) => "Showing all columns (" + m[1] + ")"],
    [/^全部の柱を表示中（えらんだ (\d+) 本は覚えています）$/, (m) => "Showing all columns (" + m[1] + " selected are saved)"],
    [/^✅ えらんだ (\d+) 本だけ表示中$/, (m) => "✅ Showing only the " + m[1] + " selected"],
    [/^えらんだ柱だけ（(\d+)本）$/, (m) => "Selected only (" + m[1] + ")"],
    [/^えらんだ柱：(\d+)本$/, (m) => "Selected: " + m[1]],
    [/^地面の標高：$/, () => "Ground elevation: "],
    [/^（地図の標高 ([-\d.]+)m）$/, (m) => "(map elevation " + m[1] + " m)"],
    [/^掘った深さ：([\d.]+)m（いちばん下の標高 ([-\d.]+)m）$/, (m) => "Drilled depth: " + m[1] + " m (bottom elevation " + m[2] + " m)"],
    [/^資料と今の地図の差：資料の方が ([\d.]+)m (高い|低い)$/, (m) => "Record vs. map: the record is " + m[1] + " m " + (m[2] === "高い" ? "higher" : "lower")],
    [/^厚さ([\d.]+m)$/, (m) => "thickness " + m[1]], [/^ ?厚さ([\d.]+m)$/, (m) => " thickness " + m[1]],
    [/^([\d.]+)mを1cm$/, (m) => m[1] + " m = 1 cm"],
    [/^地図を読み込み中…（(\d+)枚）$/, (m) => "Loading the map… (" + m[1] + " tiles)"],
    [/^国土地盤情報データベースのID：(\d+)$/, (m) => "Japan geotechnical database ID: " + m[1]],
    [/^出典：(.*)$/, (m) => "Source: " + m[1].replace("国土地盤情報データベース（一般財団法人国土地盤情報センター）", "Japan geotechnical database (NGIC)")],
    [/^半径([\d.]+)kmの土地模型（地下の地層つき）$/, (m) => "3D land model, radius " + m[1] + " km (with underground layers)"],
    [/^(.+)のまわりの大地$/, (m) => "The land around " + m[1]],
    [/^「(.*)」のときに、建物や道路などを安全につくれるように、地面の下のようすを調べた記録です。$/, (m) => "This record was made during “" + m[1] + "” to check underground conditions so buildings and roads could be built safely."],
    [/^工事のときに、建物や道路などを安全につくれるように、地面の下のようすを調べた記録です。$/, () => "This record was made during construction to check underground conditions so buildings and roads could be built safely."],
    [/^（N=([^）]*)）$/, (m) => "(N=" + m[1] + ")"],
    [/^1mm未満$/, () => "<1 mm"],
    [/^(.+)だけを残して、どこに広がっているかを見ます$/, (m) => "Keep only " + (tr(m[1]) || m[1]) + " to see where it spreads"],
  ];
  // ---- 土の名前を、ことばの組み合わせで訳す ----
  const ADJ = { "砂質": "sandy", "粘土質": "clayey", "シルト質": "silty", "礫質": "gravelly", "凝灰質": "tuffaceous", "有機質": "organic", "腐植質": "humic", "固結": "consolidated", "風化": "weathered", "硬質": "hard", "軟質": "soft" };
  const NOUN = { "盛土": "fill", "埋土": "fill", "表土": "topsoil", "旧表土": "old topsoil", "ローム": "loam", "黒ボク": "black volcanic soil", "黒ぼく": "black volcanic soil", "浮石": "pumice", "軽石": "pumice", "スコリア": "scoria",
    "粘土": "clay", "粘性土": "cohesive soil", "シルト": "silt", "細砂": "fine sand", "中砂": "medium sand", "粗砂": "coarse sand", "砂礫": "sandy gravel", "礫": "gravel", "玉石": "cobbles", "砂": "sand",
    "泥岩": "mudstone", "土丹": "mudstone (Dotan)", "砂岩": "sandstone", "泥": "mud", "腐植土": "humus soil", "有機質土": "organic soil", "凝灰岩": "tuff", "軟岩": "soft rock", "岩": "rock", "互層": "alternating layers", "部": "part", "泥岩風化部": "weathered mudstone", "記載なし": "not recorded" };
  const MIX = ["混じり", "混り", "まじり"];
  const KEYS = Object.keys(ADJ).concat(Object.keys(NOUN), MIX, ["・", "、"]).sort((a, b) => b.length - a.length);
  function soil(t) {
    const toks = []; let i = 0;
    while (i < t.length) { const k = KEYS.find((x) => t.startsWith(x, i)); if (!k) return null; toks.push(k); i += k.length; }
    if (!toks.length || !toks.some((x) => NOUN[x])) return null;
    const out = [], withs = []; let adj = [];
    toks.forEach((x, j) => {
      if (MIX.includes(x)) { const last = out.pop(); if (last) withs.push(last); return; }
      if (x === "・" || x === "、") { out.push("/"); return; }
      if (ADJ[x]) { adj.push(ADJ[x]); return; }
      out.push(adj.concat(NOUN[x]).join(" ")); adj = [];
    });
    return out.join(" ").replace(/ \/ /g, " / ") + (withs.length ? " with " + withs.join(" and ") : "");
  }
  function tr(s) {
    if (!s || !/[぀-ヿ一-鿿]/.test(s)) return null;
    if (EXACT[s] != null) return EXACT[s];
    const t = s.trim();
    if (EXACT[t] != null) return s.replace(t, EXACT[t]);
    // 前後の記号（絵文字・かっこ・矢印）をはずして、もう一度
    const m = t.match(/^([^぀-ヿ一-鿿A-Za-z0-9（(「]*)(.*?)([\s▸▴▾]*)$/);
    const core = m ? m[2] : t, pre = m ? m[1] : "", post = m ? m[3] : "";
    if (EXACT[core] != null) return s.replace(t, pre + EXACT[core] + post);
    for (const [re, fn] of PATTERNS) { const r = core.match(re); if (r) return s.replace(t, pre + fn(r) + post); }
    // 土の名前（そのまま／かっこつき／N値つき）
    const sm = core.match(/^（?([^（）]+?)）?(（N=[^）]*）)?(＊)?$/);
    if (sm) { const e = soil(sm[1]); if (e) return s.replace(t, pre + (core.startsWith("（") ? "(" + e + ")" : e) + (sm[2] ? " (N=" + sm[2].slice(3, -1) + ")" : "") + (sm[3] || "") + post); }
    return null;
  }
  // ---- 画面にあてはめる ----
  let on = false, obs = null;
  const SKIP = "script, style, textarea, input, #teacherTools, .noi18n";
  function doText(n) {
    const p = n.parentElement; if (!p || p.closest(SKIP)) return;
    const v = n.nodeValue, e = tr(v); if (e != null && e !== v) n.nodeValue = e;
  }
  function doAttrs(el) {
    if (el.closest && el.closest(SKIP)) return;
    for (const a of ["title", "placeholder", "data-tip", "aria-label"]) { const v = el.getAttribute && el.getAttribute(a); if (v) { const e = tr(v); if (e != null && e !== v) el.setAttribute(a, e); } }
  }
  function walk(root) {
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    doAttrs(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  function start() {
    if (on) return; on = true;
    document.documentElement.lang = "en";
    walk(document.body);
    obs = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "characterData") doText(m.target);
        else if (m.type === "attributes") doAttrs(m.target);
        else m.addedNodes.forEach(walk);
      }
    });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["title", "placeholder", "data-tip", "aria-label"] });
  }
  C.I18N = { start, tr, isOn: () => on };
})();
