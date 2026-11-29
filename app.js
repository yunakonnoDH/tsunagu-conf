import { firebaseConfig } from "./firebase-config.js";

const SDK = "https://www.gstatic.com/firebasejs/13.4.0";

// ---------------------------------------------
// マスタデータ（オブジェクトで管理）
// ---------------------------------------------
const ROLES = {
  dr:  { label: "医師",         short: "医", color: "#2f6fd6" },
  dds: { label: "歯科医師",     short: "歯", color: "#0f9d8a" },
  dh:  { label: "歯科衛生士",   short: "衛", color: "#e0567a" },
  ns:  { label: "看護師",       short: "看", color: "#f08a24" },
  ph:  { label: "薬剤師",       short: "薬", color: "#8a5cd6" },
  rd:  { label: "管理栄養士",   short: "栄", color: "#5aa832" },
  st:  { label: "言語聴覚士",   short: "言", color: "#c9a100" },
  cm:  { label: "ケアマネジャー", short: "ケ", color: "#6b7a8f" }
};

const TAGS = {
  report:  { label: "報告", cls: "t-report" },
  consult: { label: "相談", cls: "t-consult" },
  request: { label: "依頼", cls: "t-request" },
  urgent:  { label: "至急", cls: "t-urgent" }
};

const ROOMS = {
  caseA: { title: "症例A", icon: "A", color: "#5bc3d6", desc: "80代・在宅療養／食事中のむせが増えてきた" },
  caseB: { title: "症例B", icon: "B", color: "#8a9fe0", desc: "60代・透析通院中／歯ぐきの出血と口の渇き" },
  caseC: { title: "症例C", icon: "C", color: "#f0a36b", desc: "70代・脳梗塞後／退院前カンファレンス" },
  lobby: { title: "全体連絡", icon: "全", color: "#9aa5ae", desc: "チーム全体へのお知らせ・日程調整" }
};

// ---------------------------------------------
// 状態
// ---------------------------------------------
const state = {
  uid: null,
  name: "",
  role: "dh",
  room: "caseA",
  tag: "report",
  filter: "all",
  unsubscribe: null
};

let store; // Firebase版 or デモ版

// ---------------------------------------------
// データ保存の窓口（Firebase版）
// ---------------------------------------------
async function createFirebaseStore() {
  const { initializeApp } = await import(`${SDK}/firebase-app.js`);
  const { getDatabase, ref, push, set, remove, onChildAdded, onChildRemoved, onChildChanged, serverTimestamp }
    = await import(`${SDK}/firebase-database.js`);
  const { getAuth, signInAnonymously } = await import(`${SDK}/firebase-auth.js`);

  const app  = initializeApp(firebaseConfig);
  const db   = getDatabase(app);
  const auth = getAuth(app);

  const cred = await signInAnonymously(auth); // 匿名ログインでuidをもらう
  const msgPath = (room) => `rooms/${room}/messages`;

  return {
    mode: "firebase",
    uid: cred.user.uid,
    add(room, msg) {
      const dbRef = ref(db, msgPath(room));
      const newPostRef = push(dbRef);
      return set(newPostRef, { ...msg, time: serverTimestamp() });
    },
    remove(room, key) {
      return remove(ref(db, `${msgPath(room)}/${key}`));
    },
    toggleCheck(room, key, uid, name, checked) {
      return set(ref(db, `${msgPath(room)}/${key}/checks/${uid}`), checked ? null : name);
    },
    subscribe(room, { added, removed, changed }) {
      const dbRef = ref(db, msgPath(room));
      const offs = [
        onChildAdded(dbRef,   (snap) => added(snap.key, snap.val())),
        onChildRemoved(dbRef, (snap) => removed(snap.key)),
        onChildChanged(dbRef, (snap) => changed(snap.key, snap.val()))
      ];
      return () => offs.forEach((off) => off());
    }
  };
}

// ---------------------------------------------
// データ保存の窓口（デモ版：Firebase未設定でも動作確認できる）
// ---------------------------------------------
function createDemoStore() {
  const data = {};      // { room: { key: msg } }
  const listeners = {}; // { room: [handlers] }
  let seq = 0;
  const emit = (room, type, key) =>
    (listeners[room] || []).forEach((h) => h[type](key, data[room][key]));

  const demoSeed = [
    { uname: "山田", role: "ns", tag: "report", text: "昨日の夕食で3回むせ込みあり。とろみ付きのお茶は問題なく飲めています。" },
    { uname: "佐藤", role: "st", tag: "consult", text: "嚥下評価をしたいです。歯科の方から見て、義歯の適合はどうでしょうか？" },
    { uname: "鈴木", role: "dds", tag: "report", text: "下の義歯が合っていません。来週の訪問で調整します。" }
  ];

  const store = {
    mode: "demo",
    uid: "demo-" + Math.random().toString(36).slice(2, 8),
    add(room, msg) {
      data[room] ??= {};
      const key = "k" + (++seq);
      data[room][key] = { ...msg, time: Date.now() };
      emit(room, "added", key);
      return Promise.resolve();
    },
    remove(room, key) {
      if (!data[room]?.[key]) return Promise.resolve();
      (listeners[room] || []).forEach((h) => h.removed(key));
      delete data[room][key];
      return Promise.resolve();
    },
    toggleCheck(room, key, uid, name, checked) {
      const m = data[room][key];
      m.checks ??= {};
      if (checked) delete m.checks[uid]; else m.checks[uid] = name;
      emit(room, "changed", key);
      return Promise.resolve();
    },
    subscribe(room, handlers) {
      data[room] ??= {};
      (listeners[room] ??= []).push(handlers);
      Object.keys(data[room]).forEach((k) => handlers.added(k, data[room][k]));
      return () => { listeners[room] = listeners[room].filter((h) => h !== handlers); };
    }
  };

  demoSeed.forEach((m) => store.add("caseA", { ...m, uid: "demo-other" }));
  return store;
}

// ---------------------------------------------
// 表示まわり
// ---------------------------------------------
const escapeHTML = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtTime = (t) => {
  if (typeof t !== "number") return "";
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function messageHTML(key, m) {
  const role = ROLES[m.role] || { label: "不明", short: "?", color: "#999" };
  const tag  = TAGS[m.tag] || TAGS.report;
  const mine = m.uid === state.uid;
  const checks = m.checks || {};
  const checkedNames = Object.values(checks);
  const iChecked = !!checks[state.uid];

  return `
  <div class="msg ${mine ? "mine" : ""}" id="m_${key}" data-role="${escapeHTML(m.role)}">
    <div class="avatar" style="background:${role.color}">${role.short}</div>
    <div class="body">
      ${mine ? "" : `<div class="who">${escapeHTML(m.uname)}<span class="role" style="color:${role.color}">${role.label}</span></div>`}
      <div class="bubble">
        <span class="tag-chip ${tag.cls}">${tag.label}</span>
        <p>${escapeHTML(m.text).replace(/\n/g, "<br>")}</p>
      </div>
      <div class="meta">
        <span class="time">${fmtTime(m.time)}</span>
        <button class="check ${iChecked ? "on" : ""}" data-key="${key}" data-checked="${iChecked}">
          ✓ 確認 ${checkedNames.length || ""}
        </button>
        ${checkedNames.length ? `<span class="checked-by" title="${escapeHTML(checkedNames.join("、"))}">${escapeHTML(checkedNames.join("・"))}</span>` : ""}
        ${mine ? `<button class="del" data-key="${key}">削除</button>` : ""}
      </div>
    </div>
  </div>`;
}

function applyFilter($el) {
  const show = state.filter === "all" || $el.data("role") === state.filter;
  $el.toggle(show);
}

function scrollToBottom() {
  const out = document.getElementById("output");
  out.scrollTop = out.scrollHeight;
}

function renderRooms() {
  const html = Object.entries(ROOMS).map(([id, r]) => `
    <li class="${id === state.room ? "active" : ""}" data-room="${id}">
      <span class="room-ic" style="background:${r.color}">${r.icon}</span>
      <span class="room-txt"><strong>${r.title}</strong><small>${r.desc}</small></span>
    </li>`).join("");
  $("#roomList").html(html);
  filterRooms();
}

// 症例リストの検索（タイトルと説明文で絞り込み）
function filterRooms() {
  const q = ($("#roomSearch").val() || "").trim();
  $("#roomList li").each(function () {
    const r = ROOMS[$(this).data("room")];
    $(this).toggle(!q || (r.title + r.desc).includes(q));
  });
}

function openRoom(roomId) {
  if (state.unsubscribe) state.unsubscribe();
  state.room = roomId;
  renderRooms();
  $("#roomTitle").text(ROOMS[roomId].title);
  $("#roomDesc").text(ROOMS[roomId].desc);
  $("#text").attr("placeholder", `${ROOMS[roomId].title}へ返信…`);
  $("#output").html(`<p class="empty">まだ投稿はありません。最初の報告をしてみましょう。</p>`);

  state.unsubscribe = store.subscribe(roomId, {
    added(key, m) {
      $("#output .empty").remove();
      const $el = $(messageHTML(key, m));
      $("#output").append($el);
      applyFilter($el);
      scrollToBottom();
    },
    removed(key) {
      $(`#m_${key}`).fadeOut(200, function () { $(this).remove(); });
    },
    changed(key, m) {
      const $el = $(messageHTML(key, m));
      $(`#m_${key}`).replaceWith($el);
      applyFilter($el);
    }
  });
}

// ---------------------------------------------
// 送信
// ---------------------------------------------
const PII_PATTERNS = [
  /0\d{1,4}-?\d{1,4}-?\d{3,4}/,          // 電話番号っぽい
  /(19|20)\d{2}[\/年.-]\d{1,2}[\/月.-]\d{1,2}/, // 生年月日っぽい
  /〒?\d{3}-\d{4}/                       // 郵便番号
];

function send() {
  const text = $("#text").val().trim();
  if (!text) return;

  if (PII_PATTERNS.some((re) => re.test(text))) {
    $("#warn").text("電話番号・生年月日・郵便番号のような文字が入っています。個人情報は書かずに送り直してください。");
    return;
  }
  $("#warn").text("");

  const msg = {
    uid: state.uid,
    uname: state.name,
    role: state.role,
    tag: state.tag,
    text
  };
  store.add(state.room, msg).catch((e) => {
    console.error(e);
    $("#warn").text("送信できませんでした。Firebaseのルール設定を確認してください。");
  });
  $("#text").val("").focus();

  // 「至急」の付けっぱなしを防ぐため、送信後は「報告」に戻す
  if (state.tag === "urgent") $('.tag[data-tag="report"]').trigger("click");
}

// ---------------------------------------------
// イベント
// ---------------------------------------------
$(async function () {
  // 職種フィルターの選択肢をROLESから作る
  Object.entries(ROLES).forEach(([id, r]) =>
    $("#filter").append(`<option value="${id}">${r.label}</option>`));

  // 前回の名前・職種を復元
  $("#uname").val(localStorage.getItem("tc_name") || "");
  $("#role").val(localStorage.getItem("tc_role") || "dh");

  const isDemo = !firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith("YOUR_");
  $("#modeNote").text(isDemo
    ? "デモモード：Firebase未設定のため、データはこの画面の中だけで動きます"
    : "Firebaseに接続中…");

  try {
    store = isDemo ? createDemoStore() : await createFirebaseStore();
    if (!isDemo) $("#modeNote").text("Firebaseに接続しました");
  } catch (e) {
    console.error(e);
    $("#modeNote").text("Firebaseに接続できませんでした（匿名認証が有効か確認してください）。デモモードで起動します");
    store = createDemoStore();
  }
  state.uid = store.uid;

  $("#enter").on("click", function () {
    const name = $("#uname").val().trim();
    if (!name) { $("#uname").focus().addClass("error"); return; }
    state.name = name;
    state.role = $("#role").val();
    localStorage.setItem("tc_name", name);
    localStorage.setItem("tc_role", state.role);

    const r = ROLES[state.role];
    $("#meAvatar").text(r.short).css("background", r.color);
    $("#meName").text(name);
    $("#meRole").text(r.label);
    $("#login").addClass("hidden");
    $("#app").removeClass("hidden");
    openRoom(state.room);
    $("#text").focus();
  });
  $("#uname").on("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) $("#enter").click(); });

  // 退室（MENU・退室するボタン）
  $("#menu, #logout").on("click", function () {
    if (state.unsubscribe) state.unsubscribe();
    state.unsubscribe = null;
    $("#app").addClass("hidden").removeClass("show-talk");
    $("#login").removeClass("hidden");
  });

  // 症例検索
  $("#roomSearch").on("input", filterRooms);
  $("#searchBtn").on("click", () => $("#roomSearch").focus());

  // スマホ：症例をタップしたらトーク画面へ、‹ でリストへ戻る
  $("#roomList").on("click", "li", function () {
    openRoom($(this).data("room"));
    $("#app").addClass("show-talk");
    scrollToBottom();
  });
  $("#back").on("click", () => $("#app").removeClass("show-talk"));

  $("#tags").on("click", ".tag", function () {
    $(".tag").removeClass("active");
    $(this).addClass("active");
    state.tag = $(this).data("tag");
  });

  $("#filter").on("change", function () {
    state.filter = $(this).val();
    $("#output .msg").each(function () { applyFilter($(this)); });
  });

  $("#send").on("click", send);

  // Enterで送信／Shift+Enterで改行（日本語変換中のEnterは無視）
  $("#text").on("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.originalEvent.isComposing) {
      e.preventDefault();
      send();
    }
  });

  // 削除（自分の投稿だけボタンが出る）
  $("#output").on("click", ".del", function () {
    if (!confirm("この投稿を削除しますか？")) return;
    store.remove(state.room, $(this).data("key"));
  });

  // 確認しました（既読の代わり。誰が読んだかがチームに伝わる）
  $("#output").on("click", ".check", function () {
    const key = $(this).data("key");
    const checked = $(this).data("checked") === true;
    store.toggleCheck(state.room, key, state.uid, `${state.name}(${ROLES[state.role].short})`, checked);
  });
});
