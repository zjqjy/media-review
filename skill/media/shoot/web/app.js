"use strict";
/* shoot 素材关联面板前端 — 零依赖单页（不用 CDN，环境铁律）
 *
 * 数据流：/api/project（打开项目）→ /api/state + /api/probe →
 *   左列呈现批注（点它过滤右列）｜右列素材卡（+关联 挂批注，多对多）
 *   → 勾选批量确认（高置信预勾选）POST /api/footage → 旁车 shoot.json 落盘
 *   → 缺拍清单 = 有呈现批注、无素材关联的行（弹层表格 + 一键复制 markdown）
 * S2-D：素材卡「✂️批注」写剪辑批注（POST /api/editnote，同素材覆盖）→
 *   任务区「生成补制任务」（POST /api/tasks/generate，幂等）+
 *   「编译剪辑交接」（POST /api/handoff/compile → 05_剪辑交接/，cut 的输入）
 * 状态全在旁车 shoot.json，前端不持久化任何东西（md 本体纯净铁律）。
 */

/* ================= 状态 ================= */
const $ = s => document.querySelector(s);
const S = {
  project: null,                    // 项目根（服务端内存态，重启即失）
  state: null,                      // shoot.json 全量
  probe: new Map(),                 // file -> {exists, duration, guessed}
  selAnn: null,                     // 左列点中的批注 id（高亮+筛选基准）
  footFilter: "all",                // 素材池筛选：all | linked | unlinked（P11）
  mtypeFilter: "all",               // 素材类型筛选：all | voiceover | silent | screen（工作台 2.0）
  stageFilter: "all",               // 素材阶段筛选：all | raw | rough | fine | final
  checked: new Set(),               // 勾选的 footage id（批量确认用）
  noteImgs: {},                     // footage_id -> [批注附图 rel]（编辑中的待存列表）
  linkFid: null,                    // 正在挂接的 footage id
  reqEdit: null,                    // 正在编辑提要求的 deliverable id（S5-H）
  addMode: "footage",               // 添加弹层模式：footage 挂素材 | register 登记成果
  addZone: "staged",                // 登记成果落哪个区（staged/approved）
};
const KIND_ICON = { manual: "🎬", ai: "🤖" };
const KIND_NAME = { manual: "人工拍摄", ai: "AI 制作" };
const TASK_ICON = { reshoot: "🎥", card: "🃏", motion: "✨", aigen: "🖼" };
const TASK_TOOL = {
  card: "cards 子技能（HTML 卡）",
  motion: "vibe-motion（Remotion 动效）",
  aigen: "aigen 子技能（Seedream 生图）",
  reshoot: "人工补拍",
};
/* 工作台 2.0：素材三维 + 成果种类（与 shoot_validate 枚举一字不差） */
const MT_NAME = { voiceover: "🎤口播", silent: "🖼无声", screen: "🖥录屏" };
const STAGE_NAME = { raw: "原始", rough: "粗剪", fine: "精简", final: "成片" };
const ROLE_NAME = { spine: "主轴", visual: "配套" };
const DELIV_KIND = { rough_preview: "盘点小样", segment: "成品段",
                     rough_cut: "粗剪", final: "成片", asset: "素材" };
const META_CYCLE = {
  mtype: ["voiceover", "silent", "screen"],
  stage: ["raw", "rough", "fine", "final"],
  role: ["spine", "visual"],
};

const MIN_API_VERSION = 9;   // 服务端低于此版本 = 旧进程：<9 没有提要求/移除/登记成果

async function api(path, body) {
  const opt = body !== undefined
    ? { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body) } : {};
  const r = await fetch(path, opt);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    let msg = data.error || ("HTTP " + r.status);
    // "unknown endpoint" = 页面比服务进程新（静态文件刷了，Python 路由还是旧的）
    if (msg === "unknown endpoint")
      msg = "服务进程是旧版（没这个接口）——重启 shoot 服务（关掉跑它的终端重跑）再用此功能";
    const e = new Error(msg);
    e.status = r.status; throw e;
  }
  return data;
}

const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
                  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function setStatus(text) { $("#status").textContent = text; }
let toastTimer = null;
function toast(msg, isErr) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("err", !!isErr);
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("on"), isErr ? 4200 : 2600);
}
function cleanPath(p) {
  /* Windows「复制文件地址」自带引号、手敲常有首尾空白——剥掉再给服务端 */
  return (p || "").trim()
    .replace(/^["'\u201c\u2018\u300c]+/, "")
    .replace(/["'\u201d\u2019\u300d]+$/, "")
    .trim();
}

/* ================= 徽标 / 小工具 ================= */
function aiConf(f) {
  return (typeof f.match === "string" && f.match.startsWith("ai:"))
    ? parseFloat(f.match.slice(3)) : null;
}
function isHighConf(f) {
  /* 高置信 = 文件名精确命中，或 AI 建议置信度 ≥0.75（批量确认预勾选线） */
  if (f.match === "filename") return true;
  const c = aiConf(f);
  return c !== null && !isNaN(c) && c >= 0.75;
}
function matchBadge(f) {
  if (f.match === "filename")
    return '<span class="badge b-file">filename</span>';
  const c = aiConf(f);
  if (c !== null && !isNaN(c))
    return `<span class="badge ${c >= 0.75 ? "b-ai-hi" : "b-ai-lo"}">`
      + `ai:${c.toFixed(2)}</span>`;
  if (f.match === "manual")
    return '<span class="badge b-manual">manual</span>';
  return `<span class="badge">${esc(String(f.match || "-"))}</span>`;
}
function stateBadge(st) {
  return st === "selected"
    ? '<span class="badge b-sel">选用</span>'
    : '<span class="badge b-cand">候选</span>';
}
function fmtDur(sec) {
  if (sec == null || isNaN(sec)) return "";
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return m ? `${m}分${s % 60}秒` : `${s}秒`;
}
function annById(id) {
  return (S.state?.annotations || []).find(a => a.id === id) || null;
}
function linkedFootage(aid) {
  return (S.state?.footage || []).filter(f => (f.ann_ids || []).includes(aid));
}
function editNoteFor(fid) {
  /* 剪辑批注（S2-D）：一条素材一条批注——同 footage_id 服务端已覆盖收敛 */
  return (S.state?.editNotes || []).find(e => e.footage_id === fid) || null;
}
function cutQueue() {
  /* 待剪队列（S4）：面板专属写，AI 读队列执行粗拼渲小样 */
  return (S.state?.cutQueue || []).filter(x => typeof x === "string");
}
function latestDeliverable(aid) {
  /* 该批注最新一条成果（重剪产生新条目，面板展示最新） */
  const ds = (S.state?.deliverables || []).filter(d => d.ann_id === aid);
  return ds.length ? ds[ds.length - 1] : null;
}
function delivZones(aid) {
  /* S5 三区：该批注的 [暂存条目, 认可条目]（zone 缺省=staged，agent 追加即暂存） */
  const ds = (S.state?.deliverables || []).filter(d => d.ann_id === aid);
  return [ds.filter(d => d.zone !== "approved"),
          ds.filter(d => d.zone === "approved")];
}
function materialMeta(f) {
  /* 素材三维：显式标注优先，缺了用探测的自动猜（徽标虚线样式提示「猜的」） */
  const g = (S.probe.get(f.file) || {}).guessed || {};
  return {
    mtype: f.mtype || g.mtype || null,
    stage: f.stage || g.stage || null,
    role: f.role || g.role || null,
    explicit: !!(f.mtype || f.stage || f.role),
  };
}
function taskStateBadge(st) {
  if (st === "done") return '<span class="badge b-sel">完成</span>';
  if (st === "doing") return '<span class="badge b-ai-lo">进行中</span>';
  return '<span class="badge b-cand">待做</span>';
}

/* ================= 打开项目 ================= */
async function openProject(p) {
  p = cleanPath(p);
  if (!p) return;
  try {
    const d = await api("/api/project", { project: p });
    S.project = d.project_root;
    S.state = d.state;
    S.selAnn = null; S.checked.clear();
    $("#projInput").value = d.project_root;
    await loadProbe();
    initChecked();
    renderAll();
    const stale = (d.api_version || 1) < MIN_API_VERSION;
    setStatus(`已打开（批注 ${(S.state.annotations || []).length}，素材 `
      + `${(S.state.footage || []).length}${d.sha_ok ? "" : "，⚠ 定稿指纹不符"}）`
      + (stale ? " ｜ ⚠ 服务是旧版进程：手动添加素材等新功能不可用，请重启 shoot 服务" : ""));
    if (stale)
      toast("⚠ 服务进程比页面旧——「＋添加素材」等新功能会失败，请重启 shoot 服务", true);
  } catch (e) {
    toast("打开失败：" + e.message, true);
  }
}
$("#btnOpen").addEventListener("click", () => openProject($("#projInput").value));
$("#projInput").addEventListener("keydown", e => {
  if (e.key === "Enter") openProject($("#projInput").value);
});

async function loadProbe() {
  /* 素材在盘状态 + 视频时长（服务端 ffprobe/ffmpeg 探测，进程内缓存） */
  S.probe.clear();
  if (!S.project) return;
  try {
    const d = await api("/api/probe");
    for (const it of d.items || []) S.probe.set(it.file, it);
  } catch (e) { /* 探测失败不挡主流程，卡片只少个时长 */ }
}

function initChecked() {
  /* 高置信候选预勾选（filename / ai≥0.75），人工确认收尾 */
  S.checked.clear();
  for (const f of S.state?.footage || [])
    if (f.state === "candidate" && isHighConf(f)) S.checked.add(f.id);
}

/* ================= 写回 ================= */
async function postUpdates(updates, okMsg) {
  try {
    const r = await api("/api/footage", { updates });
    S.state = r.state;
    for (const u of updates)               // 已选用的不再留在勾选集里
      if (u.state === "selected") S.checked.delete(u.footage_id);
    renderAnn(); renderFootage();
    if (okMsg) setStatus(okMsg);
  } catch (e) {
    if (e.status === 409)
      toast("写回被拒：" + e.message, true);
    else
      toast("更新失败：" + e.message, true);
  }
}

/* 剪辑批注（S2-D）：一条素材怎么进成片——截哪段/什么效果/接在哪；
 * 可带附图 imgs（工作台 2.0：截图 Ctrl+V 指问题，AI 加工前先看图再出加工单）。
 * upsert 语义（同 footage_id 覆盖），sha 拦截时服务端 409。 */
async function postEditNote(fid, note, imgs) {
  try {
    const r = await api("/api/editnote",
      { footage_id: fid, note, imgs: imgs || [] });
    S.state = r.state;
    delete S.noteImgs[fid];
    renderFootage();
    setStatus(`✂️ ${fid} 剪辑批注已存`
      + (r.editnote?.imgs?.length ? `（附图 ${r.editnote.imgs.length} 张）` : ""));
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "剪辑批注保存失败：")
      + e.message, true);
  }
}

/* 批注附图（工作台 2.0）：blob → base64 → /api/note_img → 待存列表 → 只刷这张卡的
 * 缩略图（不重绘整卡，避免打断正在输入的批注文字） */
function noteImgsOf(fid) {
  if (S.noteImgs[fid]) return S.noteImgs[fid];
  const en = editNoteFor(fid);
  return en ? (en.imgs || []) : [];
}
async function uploadNoteImg(fid, blob, ext, autosave) {
  try {
    const b64 = await new Promise((res, rej) => {
      const rd = new FileReader();
      rd.onload = () => res(String(rd.result).split(",")[1] || "");
      rd.onerror = () => rej(new Error("读图失败"));
      rd.readAsDataURL(blob);
    });
    const d = await api("/api/note_img", { data_b64: b64, ext });
    (S.noteImgs[fid] = noteImgsOf(fid).slice()).push(d.rel);
    refreshNoteThumbs(fid);
    if (autosave) {
      const en = editNoteFor(fid);
      await postEditNote(fid, en ? en.note : "", noteImgsOf(fid));
      toast("📸 已截图附到该素材的批注（点它 ✂️批注 可补文字说明）");
    } else {
      setStatus(`附图已上传（${d.rel}）——保存批注时一并落盘`);
    }
  } catch (e) {
    toast("附图上传失败：" + e.message, true);
  }
}
let noteImgTarget = null;
function refreshNoteThumbs(fid) {
  const card = document.querySelector(`.fcard[data-fid="${CSS.escape(fid)}"]`);
  if (!card) return;
  const wrap = card.querySelector(".enote-thumbs");
  const ein = card.querySelector(".enote-in");
  const en = editNoteFor(fid);
  wrap.innerHTML = "";
  for (const rel of noteImgsOf(fid)) {
    const chip = document.createElement("span");
    chip.className = "nthumb";
    const im = document.createElement("img");
    im.src = "/media?file=" + encodeURIComponent(rel);
    im.title = `${rel}——点开看大图`;
    im.addEventListener("click", () =>
      openDelivPreview({ id: `${fid} 附图`, file: rel }));
    const x = document.createElement("button");
    x.className = "nx";
    x.textContent = "✕";
    x.title = "移除这张附图（立即保存）";
    x.addEventListener("click", () => {
      S.noteImgs[fid] = noteImgsOf(fid).filter(v => v !== rel);
      postEditNote(fid,
        ein.classList.contains("on") ? ein.value : (en ? en.note : ""),
        S.noteImgs[fid]);
    });
    chip.append(im, x);
    wrap.appendChild(chip);
  }
  const att = document.createElement("button");
  att.className = "nattach";
  att.textContent = "📎附图";
  att.title = "选图片文件上传；截图可直接 Ctrl+V 贴进批注输入框";
  att.addEventListener("click", () => {
    noteImgTarget = fid;
    $("#noteImgFile").click();
  });
  wrap.appendChild(att);
}

/* ================= 待剪队列 / 交付闭环（S4） =================
 * 「✂️剪这个」把批注排进 cutQueue（面板专属写）；复制指令粘进 zcode/codex
 * 对话，AI 跑 粗拼小样.py --queue 逐个渲小样、自动挂回 deliverables 并消化队列；
 * 面板刷新即见 ▶小样点开即预览——工作台 → AI 对话 → 回到工作台。 */
async function toggleCutQueue(aid, action) {
  if (!S.project) { toast("先打开项目"); return; }
  try {
    const r = await api("/api/cut_queue", { action, ann_id: aid });
    S.state = r.state;
    renderAnn(); renderCutbar();
    setStatus(action === "add" ? `⏳ ${aid} 已排进待剪队列` : `${aid} 已移出队列`);
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "排队失败：") + e.message, true);
  }
}

function cutInstruction() {
  /* 可复制指令（工作台 2.0：剪这个 = AI 加工出成品段）：粘进任何 agent 对话都能执行。
   * 注意口径与剪辑加工.py 实际 CLI 一致——AI 出加工单后逐条 --ann/--plan（没有 --queue）。
   * S5-H：deliverables[].req（暂存卡 ✂️提要求）有存的逐条带上——AI 照「该版+要求」出下一版 */
  const q = cutQueue();
  const reqs = (S.state?.deliverables || []).filter(d => d.req);
  const reqLines = reqs.length
    ? "\n用户已存的追加要求（deliverables[].req，对指定版本出下一版）：\n"
      + reqs.map(d => `- ${d.ann_id}：在 ${d.file} 基础上——${d.req}`).join("\n") + "\n"
    : "";
  return "把待剪批注逐条加工成成品段并挂回工作台（🔧加工核+cards）：\n"
    + `shoot.json cutQueue：${q.join(" ") || "（空）"}。对每条：\n`
    + "1) 读批注引文/提示 + 素材卡✂️批注（含附图，先看图）→ 出加工单 JSON\n"
    + `   （spine=挂接的主轴料；画面按挂接顺序铺；crop/delogo 去「品牌壳」，`
    + "坐标用主轴原始分辨率；视觉强化/插卡/段标准件）\n"
    + reqLines
    + `2) python shoot/scripts/剪辑加工.py "${S.project}" --ann R03 --plan 加工单_R03.json\n`
    + "   （先 --dry-run 校验再真渲；成品段 kind=segment 自动挂回暂存区并消化队列，"
    + "面板暂存区刷新即见；没有主轴段/料不齐的条目跳过并说明原因）";
}

function renderCutbar() {
  const bar = $("#cutbar");
  const q = cutQueue();
  bar.hidden = !S.project || !q.length;
  if (bar.hidden) return;
  const chips = $("#cutQueueChips");
  chips.innerHTML = "";
  for (const aid of q) {
    const c = document.createElement("button");
    c.className = "chip on";
    c.textContent = aid;
    c.title = "点它移出待剪队列";
    c.addEventListener("click", () => toggleCutQueue(aid, "remove"));
    chips.appendChild(c);
  }
}

$("#btnCopyCut").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(cutInstruction());
    setStatus("剪指令已复制 → 粘进 zcode/codex 对话，AI 渲完自动挂回");
    toast("剪指令已复制——去对话粘贴即可");
  } catch (e) {
    toast("复制失败: " + e.message, true);
  }
});
$("#btnCutClear").addEventListener("click", async () => {
  if (!S.project) return;
  try {
    const r = await api("/api/cut_queue", { action: "clear" });
    S.state = r.state;
    renderAnn(); renderCutbar();
    setStatus("待剪队列已清空");
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "清空失败：") + e.message, true);
  }
});

/* 粗剪指令（工作台 2.0 工具挂载）：勾选原始素材 → 生成 cut 规程粗剪指令，
 * AI 粗剪完把产物登记回面板（/api/footage/add）——口播出段第一步不用跑终端记命令 */
$("#btnRoughCmd").addEventListener("click", async () => {
  if (!S.project) { toast("先打开项目"); return; }
  const all = S.state?.footage || [];
  const files = [...S.checked]
    .map(fid => (all.find(x => x.id === fid) || {}).file)
    .filter(Boolean);
  if (!files.length) { toast("先勾选要粗剪的原始素材（右列卡片勾选框）"); return; }
  const txt = "口播粗剪（🔧cut 规程·转录剪切稿流程）：\n"
    + "素材：\n" + files.map(f => `  ${S.project}/${f}`).join("\n") + "\n"
    + "产物放 04_粗剪/，按批注分文件命名（如 R01_开头冷开场_粗剪.mp4）。\n"
    + "注意 srt_cut 产物 ffmpeg -ss 寻址偏移坑——顺序解码 + trim 重渲。\n"
    + "粗剪完把每条产物登记回面板（add 完在面板点徽标把 stage 改成「粗剪」）：\n"
    + `curl -X POST ${location.origin}/api/footage/add `
    + `-H "Content-Type: application/json" `
    + `-d "{\\"files\\":[\\"04_粗剪/R01_xxx_粗剪.mp4\\"],\\"ann_ids\\":[\\"R01\\"]}"`;
  try {
    await navigator.clipboard.writeText(txt);
    setStatus(`粗剪指令已复制（${files.length} 段素材）→ 粘进对话让 AI 跑 cut 规程`);
    toast("粗剪指令已复制");
  } catch (e) {
    toast("复制失败: " + e.message, true);
  }
});

/* ================= 左列：呈现批注 ================= */
function renderAnn() {
  const wrap = $("#annList");
  const anns = S.state?.annotations || [];
  const linkedSet = new Set((S.state?.footage || [])
    .flatMap(f => f.ann_ids || []));
  let missing = 0;
  for (const a of anns) if (!linkedSet.has(a.id)) missing++;
  $("#annCnt").textContent = anns.length
    ? `（缺素材 ${missing}/${anns.length}）` : "";
  if (!anns.length) {
    wrap.innerHTML = '<div class="btip">'
      + (S.project ? "旁车里还没有呈现批注——先去 draft 定稿版打批注"
                   : "先在顶部输入项目根打开") + "</div>";
    return;
  }
  wrap.innerHTML = "";
  for (const a of anns) {
    const n = linkedFootage(a.id).length;
    const row = document.createElement("div");
    row.className = "arow"
      + (S.selAnn === a.id ? " sel" : "")
      + (n ? "" : " lacking");
    const qd = cutQueue().includes(a.id);
    const dv = latestDeliverable(a.id);
    const [staged, approved] = delivZones(a.id);
    row.innerHTML =
      `<div class="ahead"><span class="aid">${KIND_ICON[a.kind] || "🎬"} `
      + `${esc(a.id)}</span>`
      + `<span class="acnt">${n ? `已挂 ${n}` : "缺"}</span>`
      + (staged.length
          ? `<span class="zcnt" title="暂存区有 ${staged.length} 条待验收迭代">暂${staged.length}</span>` : "")
      + (approved.length
          ? `<span class="zcnt ok" title="成果区已有认可定稿段">成✓</span>` : "")
      + `<button class="act-cut${qd ? " on" : ""}" title="${qd
          ? "从待剪队列移除"
          : "排进 AI 加工队列——复制指令粘进对话，AI 按批注要求加工出成品段自动挂回"}">`
      + `${qd ? "已排队 ✓" : "✂️剪这个"}</button></div>`
      + (a.quote ? `<div class="aquote">「${esc(a.quote)}」</div>` : "")
      + (a.kind === "ai"
          ? (a.ai_type ? `<div class="ahint">类型：${esc(a.ai_type)}</div>` : "")
            + (a.ai_brief ? `<div class="ahint">${esc(a.ai_brief)}</div>` : "")
          : (a.shoot_hint ? `<div class="ahint">${esc(a.shoot_hint)}</div>` : ""))
      + (dv ? `<button class="deliv${dv.zone === "approved" ? " ok" : ""}" title="`
            + `${esc(dv.note || DELIV_KIND[dv.kind] || "成果")}（${dv.zone === "approved" ? "成果区" : "暂存区"}）——点开预览">`
            + `${dv.zone === "approved" ? "▶成果" : "▶暂存"} `
            + `${esc(dv.file.split("/").pop())}</button>` : "");
    row.addEventListener("click", () => {
      S.selAnn = S.selAnn === a.id ? null : a.id;
      renderAnn(); renderFootage();
    });
    row.querySelector(".act-cut").addEventListener("click", e => {
      e.stopPropagation();               // 行点击是过滤、按钮是排队，别串
      toggleCutQueue(a.id, qd ? "remove" : "add");
    });
    const dvBtn = row.querySelector(".deliv");
    if (dvBtn) dvBtn.addEventListener("click", e => {
      e.stopPropagation();
      openDelivPreview(dv);
    });
    wrap.appendChild(row);
  }
}

/* ================= 右列：素材卡（工作区素材池，P11） =================
 * 点批注不再把右列关小黑屋——默认仍显示全部素材，已挂所选批注的高亮；
 * 筛选器（全部/已挂/未挂）只是浏览辅助。多对多：一段素材可挂多条批注，
 * 一条批注可挂工作区任意多段素材。 */
function linkedCount(filter, selAnn) {
  const all = S.state?.footage || [];
  return all.filter(f => selAnn
    ? (f.ann_ids || []).includes(selAnn) === (filter === "linked")
    : (f.ann_ids || []).length > 0 === (filter === "linked")).length;
}

function footList() {
  /* 当前筛选下的素材列表（renderFootage 与预览共用一份口径）；
     类型×阶段先筛（工作台 2.0 治乱），再叠已挂/未挂口径 */
  const all = S.state?.footage || [];
  let pool = all;
  if (S.mtypeFilter !== "all")
    pool = pool.filter(f => materialMeta(f).mtype === S.mtypeFilter);
  if (S.stageFilter !== "all")
    pool = pool.filter(f => materialMeta(f).stage === S.stageFilter);
  if (S.footFilter === "linked")
    return pool.filter(f => S.selAnn
      ? (f.ann_ids || []).includes(S.selAnn) : (f.ann_ids || []).length > 0);
  if (S.footFilter === "unlinked")
    return pool.filter(f => S.selAnn
      ? !(f.ann_ids || []).includes(S.selAnn) : !(f.ann_ids || []).length);
  return pool;
}

function renderFootage() {
  const grid = $("#footGrid");
  const all = S.state?.footage || [];
  if (S.selAnn) return renderAnnGroups(grid, all);  // S5 三区视图
  // —— 筛选器（chips）：全部 / 已挂 / 未挂（选中批注时相对它，否则相对任意批注）
  const fbar = $("#footFilters");
  fbar.innerHTML = "";
  const mkBtn = (key, label) => {
    const b = document.createElement("button");
    b.className = "ffbtn" + (S.footFilter === key ? " on" : "");
    const n = key === "all" ? all.length : linkedCount(key, S.selAnn);
    b.textContent = `${label} ${n}`;
    b.addEventListener("click", () => { S.footFilter = key; renderFootage(); });
    fbar.appendChild(b);
  };
  mkBtn("all", "全部素材");
  mkBtn("linked", S.selAnn ? `已挂 ${S.selAnn}` : "已挂批注");
  mkBtn("unlinked", "未挂");
  // —— 类型×阶段筛选（工作台 2.0 治乱）：猜测与显式标注都参与计数
  const mbar = $("#metaFilters");
  mbar.innerHTML = "";
  const mkMeta = (key, options, names, current) => {
    if (key === "stage") {
      const sep = document.createElement("span");
      sep.className = "mfsep";
      sep.textContent = "｜";
      mbar.appendChild(sep);
    }
    const mk = (val, label) => {
      const b = document.createElement("button");
      b.className = "mfbtn" + (current === val ? " on" : "");
      const n = val === "all" ? all.length
        : all.filter(f => materialMeta(f)[key] === val).length;
      b.textContent = `${label} ${n}`;
      b.addEventListener("click", () => {
        if (key === "mtype") S.mtypeFilter = val; else S.stageFilter = val;
        renderFootage();
      });
      mbar.appendChild(b);
    };
    mk("all", key === "mtype" ? "全部类型" : "全部阶段");
    for (const v of options) mk(v, names[v]);
  };
  mkMeta("mtype", Object.keys(MT_NAME), MT_NAME, S.mtypeFilter);
  mkMeta("stage", Object.keys(STAGE_NAME), STAGE_NAME, S.stageFilter);
  // —— 列表
  const list = footList();
  $("#footCnt").textContent = all.length
    ? `素材 ${list.length === all.length ? all.length : `${list.length}/${all.length}`}`
    : "";
  $("#chkCnt").textContent = S.checked.size ? `已勾选 ${S.checked.size}` : "";
  $("#btnConfirm").disabled = !S.checked.size;
  if (!all.length) {
    grid.innerHTML = '<div class="empty-tip">'
      + (S.project
          ? "旁车里还没有素材——点上方「＋添加素材」手动登记，<br>素材按命名约定拍回来时也可批量匹配：<code>python 素材回收.py &lt;项目根&gt;</code>"
          : "打开项目后，这里显示素材卡")
      + "</div>";
    return;
  }
  if (!list.length) {
    grid.innerHTML = '<div class="empty-tip">'
      + (S.footFilter === "linked"
          ? (S.selAnn
              ? `「${esc(S.selAnn)}」还没挂任何素材——工作区共 ${all.length} 段可挂：切回「全部素材」，点素材卡「+关联」`
              : "还没有素材挂到任何批注")
          : "全部素材都挂上了 ✓")
      + "</div>";
    return;
  }
  grid.innerHTML = "";
  for (const f of list) grid.appendChild(footCard(f));
}

function metaBadgeHtml(f, key, names) {
  /* 素材三维徽标：显式标注实心、自动猜虚线——点一下循环切值并落盘（人工改标） */
  const m = materialMeta(f);
  const v = m[key];
  if (!v) return "";
  const tip = m.explicit ? `${names[v]}——点改` : `${names[v]}（自动猜的）——点一下变人工标注`;
  return `<button class="meta-badge${m.explicit ? " on" : " guess"}"`
    + ` data-mkey="${key}" title="${tip}">${names[v]}</button>`;
}

/* ================= 三区视图（S5-H 看板版）：选 R 后 素材区→暂存区→成果区
 * 三竖列按流转方向摆，瘦卡列内滚动；流转规则：
 *   素材区 ─✂️剪这个/提要求─▶ 暂存区（版本堆）─✓认可─▶ 成果区（一R一定稿）─🎬─▶ 草稿
 *   回程：↩退回暂存（随时反悔）；📖读回草稿（剪映删完拼回暂存） */
function renderAnnGroups(grid, all) {
  /* 点选某条 R，工作区变三竖列看板；再点一次批注回到全局素材池 */
  $("#footFilters").innerHTML = "";
  $("#metaFilters").innerHTML = "";
  const aid = S.selAnn;
  const mats = linkedFootage(aid);
  const [staged, approved] = delivZones(aid);
  $("#footCnt").textContent =
    `素材 ${mats.length} · 暂存 ${staged.length} · 成果 ${approved.length}`;
  $("#chkCnt").textContent = S.checked.size ? `已勾选 ${S.checked.size}` : "";
  $("#btnConfirm").disabled = !S.checked.size;
  grid.innerHTML = "";
  const cols = document.createElement("div");
  cols.className = "zcols";
  const sec = (cls, title, tip, headBtn, nodes) => {
    const s = document.createElement("section");
    s.className = "zsec " + cls;
    const head = document.createElement("div");
    head.className = "zhead";
    head.innerHTML = `<strong>${title} <span class="cnt">${nodes.length}</span></strong>`
      + `<span class="ztip">${tip}</span><span style="flex:1"></span>`;
    if (headBtn) head.appendChild(headBtn);
    s.appendChild(head);
    const body = document.createElement("div");
    body.className = "zbody";
    for (const n of nodes) body.appendChild(n);
    if (!nodes.length) {
      const e = document.createElement("div");
      e.className = "zempty";
      s.appendChild(body);
      s.appendChild(e);
    } else s.appendChild(body);
    cols.appendChild(s);
    return body;
  };
  // —— ① 素材区：完整素材卡竖排（区头 ＋挂素材 预选本 R）；选用的浮最上
  const matsSorted = [...mats].sort((a, b) =>
    (b.state === "selected") - (a.state === "selected"));
  const addMat = document.createElement("button");
  addMat.className = "zadd";
  addMat.textContent = "＋挂素材";
  addMat.title = "浏览项目文件登记成素材并直接挂到这条 R";
  addMat.addEventListener("click", () => openAdd());
  const matBody = sec("z-mat", "① 素材区",
    "原料池——✂️批注 提要求 / ✂️剪这个 发起加工", addMat,
    matsSorted.map(f => footCard(f)));
  if (!mats.length) matBody.parentElement.querySelector(".zempty").innerHTML =
    "这条 R 还没挂素材——点右上「＋挂素材」，或回素材池用「+关联」";
  // —— ② 暂存区：版本堆（最新高亮，每版 ✂️提要求）
  const addStg = document.createElement("button");
  addStg.className = "zadd";
  addStg.textContent = "＋登记成果";
  addStg.title = "把盘上已有文件登记成这条 R 的暂存成果";
  addStg.addEventListener("click", () => openRegister("staged"));
  const stgBody = sec("z-staged", "② 暂存区",
    "版本堆——最新在上，逐版提要求 / 认可", addStg,
    staged.map((d, i) => delivCard(d, false, i === staged.length - 1)));
  if (!staged.length) stgBody.parentElement.querySelector(".zempty").innerHTML =
    "还没有迭代产物——批注上「✂️剪这个」发起 AI 加工，成品段自动落到这里";
  // —— ③ 成果区：定稿槽（同 R 一条）
  const addApp = document.createElement("button");
  addApp.className = "zadd";
  addApp.textContent = "＋登记成果";
  addApp.title = "把盘上已有文件直接登记成这条 R 的定稿段";
  addApp.addEventListener("click", () => openRegister("approved"));
  const appBody = sec("z-approved", "③ 成果区",
    "一 R 一定稿——🎬草稿按 R 序拼这些", addApp,
    approved.map(d => delivCard(d, true, false)));
  if (!approved.length) appBody.parentElement.querySelector(".zempty").innerHTML =
    "空的——在暂存区挑满意的 ✓认可；口播段在素材卡上「✓进成果区」直接认可";
  grid.appendChild(cols);
}

function delivCard(d, isApproved, isNewest) {
  /* 暂存/成果卡（S5-H）：▶看 + 提要求(暂存) + 认可/退回 + ✕移除；
     提要求 = 对这一版写追加指令（存 req + 自动排队，AI 照「此版+要求」出下一版） */
  const card = document.createElement("div");
  card.className = "dcard3" + (isApproved ? " ok" : "")
    + (isNewest && !isApproved ? " newest" : "");
  const head = document.createElement("div");
  head.className = "vhead";
  head.innerHTML =
    (isNewest && !isApproved ? '<span class="vtag">最新</span>' : "")
    + `<span class="aid">${esc(d.ann_id)}</span>`
    + `<span class="badge ${isApproved ? "b-sel" : "b-cand"}">`
      + `${esc(DELIV_KIND[d.kind] || d.kind)}</span>`
    + `<span class="dfile" title="${esc(d.file)}｜${esc(d.note || "")}">`
      + `${esc(d.file.split("/").pop())}</span>`
    + (d.note ? `<span class="dnote" title="${esc(d.note)}">${esc(d.note)}</span>` : "");
  card.appendChild(head);
  const facts = document.createElement("div");
  facts.className = "facts";
  const see = document.createElement("button");
  see.className = "act-dv";
  see.textContent = "▶看";
  see.title = "预览这一版";
  see.addEventListener("click", () => openDelivPreview(d));
  facts.appendChild(see);
  if (!isApproved) {
    const req = document.createElement("button");
    req.className = "act-req";
    req.textContent = "✂️提要求";
    req.title = "对这一版写追加指令——存到这条成果并自动排进待剪队列，"
      + "AI 照「此版+要求」出下一版";
    req.addEventListener("click", () => {
      S.reqEdit = S.reqEdit === d.id ? null : d.id;
      renderAnnGroups($("#footGrid"), S.state?.footage || []);
    });
    facts.appendChild(req);
    const ok = document.createElement("button");
    ok.className = "act-zone";
    ok.textContent = "✓认可";
    ok.title = "满意了——进成果区；同批注旧成果自动退回暂存";
    ok.addEventListener("click", () => setDelivZone(d, "approved"));
    facts.appendChild(ok);
  } else {
    const back = document.createElement("button");
    back.className = "act-zone back";
    back.textContent = "↩退回暂存";
    back.title = "反悔了——退回暂存区继续改（草稿生成前都留活口）";
    back.addEventListener("click", () => setDelivZone(d, "staged"));
    facts.appendChild(back);
  }
  const del = document.createElement("button");
  del.className = "act-del";
  del.textContent = "✕移除";
  del.title = "删这条登记（盘上文件不动）——暂存历史想干净时用";
  del.addEventListener("click", async () => {
    if (!confirm(`移除登记 ${d.id}（${d.file.split("/").pop()}）？\n盘上文件不动，只删工作台这条记录。`)) return;
    try {
      const r = await api("/api/deliv_remove", { deliv_id: d.id });
      S.state = r.state;
      toast(`${d.id} 登记已移除（文件没动）`);
      renderAll();
    } catch (e) {
      toast((e.status === 409 ? "写回被拒：" : "移除失败：") + e.message, true);
    }
  });
  facts.appendChild(del);
  card.appendChild(facts);
  // —— 已存要求条 / 提要求输入框（编辑态）
  if (!isApproved && S.reqEdit === d.id) {
    const row = document.createElement("div");
    row.className = "req-in";
    const inp = document.createElement("input");
    inp.placeholder = "对这一版的追加要求：如「品牌标再遮严一点」「0:12 那句卡掉重录」…";
    inp.value = d.req || "";
    inp.dataset.fid = d.id;
    const save = document.createElement("button");
    save.textContent = "存要求";
    save.addEventListener("click", () => saveDelivReq(d, inp.value));
    inp.addEventListener("keydown", e => {
      if (e.key === "Enter") saveDelivReq(d, inp.value);
      if (e.key === "Escape") { S.reqEdit = null; renderAnnGroups($("#footGrid"), S.state?.footage || []); }
    });
    row.append(inp, save);
    card.appendChild(row);
  } else if (d.req) {
    const saved = document.createElement("div");
    saved.className = "req-saved";
    saved.textContent = `已存要求：${d.req}——AI 剪 ${d.ann_id} 时按这条出下一版`;
    card.appendChild(saved);
  }
  return card;
}

async function saveDelivReq(d, req) {
  try {
    const r = await api("/api/deliv_req", { deliv_id: d.id, req });
    S.state = r.state;
    S.reqEdit = null;
    toast(req
      ? `已存要求并排进待剪队列——点「📋复制剪指令」粘给 AI（在「${d.file.split("/").pop()}」基础上出下一版）`
      : "要求已清除");
    renderAll();
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "存要求失败：") + e.message, true);
  }
}

async function setDelivZone(d, zone) {
  try {
    const r = await api("/api/deliv_zone", { deliv_id: d.id, zone });
    S.state = r.state;
    const rev = (r.revoked || []).join("、");
    toast(zone === "approved"
      ? `${d.ann_id} 已进成果区${rev ? `（旧成果 ${rev} 自动退回暂存）` : ""}`
      : `${d.ann_id} 已退回暂存区`);
    renderAll();
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "操作失败：") + e.message, true);
  }
}

async function adoptFootage(f) {
  /* 素材卡「✓进成果区」（S5）：口播段/精简成片段直接认可，按挂接批注各生成成果 */
  try {
    const r = await api("/api/deliv_from_footage", { footage_id: f.id });
    S.state = r.state;
    const anns = (r.added || []).map(x => x.ann_id).join("、");
    const rev = (r.revoked || []).join("、");
    toast(anns
      ? `${f.id} 已进成果区（${anns}）${rev ? `，旧成果 ${rev} 退回暂存` : ""}`
      : "这段素材已经认可过（同文件同批注），无需重复");
    renderAll();
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "进成果区失败：") + e.message, true);
  }
}

function footCard(f) {
  const pr = S.probe.get(f.file) || {};
  const dir = f.file.includes("/") ? f.file.slice(0, f.file.lastIndexOf("/")) : "";
  const base = f.file.split("/").pop();
  const en = editNoteFor(f.id);   // 剪辑批注（S2-D）：已有就直接显示在卡上
  const card = document.createElement("div");
  card.dataset.fid = f.id;
  card.className = "fcard"
    + (f.state === "selected" ? " is-sel" : "")
    + (pr.exists === false ? " is-missing" : "")
    + (S.selAnn && (f.ann_ids || []).includes(S.selAnn) ? " is-hilite" : "");
  card.innerHTML =
    '<div class="fhead">'
    + `<input type="checkbox" class="fchk" data-fid="${esc(f.id)}"`
    +   (S.checked.has(f.id) ? " checked" : "") + ' title="勾选后批量确认选用">'
    + `<span class="fname" title="${esc(f.file)}">${esc(base)}</span>`
    + "</div>"
    + (dir ? `<div class="fdir">${esc(dir)}/</div>` : '<div class="fdir"></div>')
    + '<div class="fbadges">'
    +   (pr.duration != null ? `<span class="fdur">${esc(fmtDur(pr.duration))}</span>` : "")
    +   (pr.exists === false ? '<span class="badge b-warn">⚠ 文件缺失</span>' : "")
    +   matchBadge(f) + stateBadge(f.state)
    +   metaBadgeHtml(f, "mtype", MT_NAME)
    +   metaBadgeHtml(f, "stage", STAGE_NAME)
    +   metaBadgeHtml(f, "role", ROLE_NAME)
    + "</div>"
    + '<div class="fchips"></div>'
    + '<div class="facts">'
    +   '<button class="act-pv" title="预览素材：视频可拖进度条，←/→ 连续看">▶预览</button>'
    +   '<button class="act-link" title="挂到呈现批注（多对多）">+关联</button>'
    +   `<button class="act-state" title="候选 / 选用切换">${f.state === "selected" ? "↩ 退回候选" : "✓ 选用"}</button>`
    +   '<button class="act-enote" title="剪辑批注：这段素材怎么进成片——截哪段 / 什么效果 / 接在哪">✂️批注</button>'
    +   '<button class="act-adopt" hidden title="口播段/成片段直接认可进成果区——生成草稿时按 R 序进时间轴">✓进成果区</button>'
    + "</div>"
    + `<div class="enote${en ? " has" : ""}">${en ? "✂️ " + esc(en.note) : ""}</div>`
    + `<input class="enote-in" placeholder="剪辑批注：截哪段 / 什么效果 / 接在哪…（截图可直接 Ctrl+V 附图）" value="${esc(en ? en.note : "")}" spellcheck="false">`
    + '<div class="enote-thumbs"></div>'
    + `<input class="fnote" placeholder="备注（素材收货情况、拍摄质量等）" value="${esc(f.note || "")}" spellcheck="false">`;

  card.querySelector(".fchk").addEventListener("change", e => {
    if (e.target.checked) S.checked.add(f.id); else S.checked.delete(f.id);
    $("#chkCnt").textContent = S.checked.size ? `已勾选 ${S.checked.size}` : "";
    $("#btnConfirm").disabled = !S.checked.size;
  });
  card.querySelector(".act-pv").addEventListener("click", () => openPreview(f.id));
  const fnEl = card.querySelector(".fname");   // 点文件名也能预览
  fnEl.addEventListener("click", () => openPreview(f.id));
  card.querySelector(".act-link").addEventListener("click", () => openLink(f.id));
  const adoptBtn = card.querySelector(".act-adopt");
  const mstage = materialMeta(f).stage;
  if (mstage === "fine" || mstage === "final") {
    adoptBtn.hidden = false;
    adoptBtn.title = `${STAGE_NAME[mstage]}段直接认可进成果区`
      + "——生成剪映草稿时按 R 序进时间轴";
    adoptBtn.addEventListener("click", () => adoptFootage(f));
  }
  // ✕移出本R（S5-H 三区视图专用）：只解除这条批注挂接，别的 R 不动
  if (S.selAnn && (f.ann_ids || []).includes(S.selAnn)) {
    const un = document.createElement("button");
    un.className = "act-unlink";
    un.textContent = "✕移出本R";
    un.title = `只解除与 ${S.selAnn} 的挂接（其他批注不受影响，可随时再挂回来）`;
    un.addEventListener("click", () => {
      postUpdates([{ footage_id: f.id,
        ann_ids: (f.ann_ids || []).filter(a => a !== S.selAnn) }],
        `${f.id} 已移出 ${S.selAnn}`);
    });
    adoptBtn.parentElement.insertBefore(un, adoptBtn);
  }
  card.querySelector(".act-state").addEventListener("click", () => {
    postUpdates([{ footage_id: f.id,
      state: f.state === "selected" ? "candidate" : "selected" }],
      `${f.id} → ${f.state === "selected" ? "候选" : "选用"}`);
  });
  const ebtn = card.querySelector(".act-enote");
  const ein = card.querySelector(".enote-in");
  const ediv = card.querySelector(".enote");
  const openEnote = () => {
    if (ein.classList.toggle("on")) {
      S.noteImgs[f.id] = noteImgsOf(f.id).slice();   // 进编辑态：带出既有附图
      refreshNoteThumbs(f.id);
      ein.focus(); ein.select();
    }
  };
  // 批注条本身就是编辑入口（P9：保存后想再改，点黄条即可，不用找小按钮）
  ebtn.addEventListener("click", openEnote);
  if (en) {
    ediv.title = "点它修改剪辑批注";
    ediv.addEventListener("click", openEnote);
  }
  ein.addEventListener("paste", e => {
    // 工作台 2.0：截图 Ctrl+V 直接附图——剪辑要求配图，AI 加工先看图
    const items = [...(e.clipboardData?.items || [])]
      .filter(i => i.type.startsWith("image/"));
    if (!items.length) return;
    e.preventDefault();
    for (const it of items) {
      const blob = it.getAsFile();
      if (!blob) continue;
      uploadNoteImg(f.id, blob,
        (it.type.split("/")[1] || "png").replace("jpeg", "jpg"));
    }
  });
  ein.addEventListener("change", () => {
    ein.classList.remove("on");
    const curImgs = noteImgsOf(f.id);
    const imgsChanged = JSON.stringify(curImgs)
      !== JSON.stringify(en ? (en.imgs || []) : []);
    if (ein.value === (en ? en.note : "") && !imgsChanged) return;
    postEditNote(f.id, ein.value, curImgs); // upsert：文字或附图有变都存（P18：只贴图不改字也要存上）
  });
  ein.addEventListener("keydown", e => {
    if (e.key === "Enter") ein.blur();
    if (e.key === "Escape") {
      ein.value = en ? en.note : "";
      delete S.noteImgs[f.id];
      ein.classList.remove("on");
      refreshNoteThumbs(f.id);
    }
  });
  refreshNoteThumbs(f.id);
  const note = card.querySelector(".fnote");
  note.addEventListener("change", () => {
    if (note.value === (f.note || "")) return;
    postUpdates([{ footage_id: f.id, note: note.value }], `${f.id} 备注已存`);
  });
  const chips = card.querySelector(".fchips");
  for (const aid of f.ann_ids || []) {
    const chip = document.createElement("button");
    chip.className = "chip" + (aid === S.selAnn ? " on" : "");
    chip.textContent = aid;
    chip.title = "点它过滤看这条批注";
    chip.addEventListener("click", () => {
      S.selAnn = aid; renderAnn(); renderFootage();
    });
    chips.appendChild(chip);
  }
  if (!(f.ann_ids || []).length) {
    const tip = document.createElement("span");
    tip.className = "chip none";
    tip.textContent = "未挂批注";
    chips.appendChild(tip);
  }
  // 素材三维徽标：点击循环切值（猜的→点一下即成人工标注）
  card.querySelectorAll(".meta-badge").forEach(b => {
    b.addEventListener("click", () => {
      const key = b.dataset.mkey;
      const order = META_CYCLE[key];
      const cur = materialMeta(f)[key] || order[0];
      const next = order[(order.indexOf(cur) + 1) % order.length];
      postUpdates([{ footage_id: f.id, [key]: next }],
        `${f.id} ${key} → ${next}`);
    });
  });
  return card;
}

/* ================= 批量确认 ================= */
$("#btnConfirm").addEventListener("click", () => {
  if (!S.checked.size) return;
  const updates = [...S.checked].map(fid => ({ footage_id: fid, state: "selected" }));
  postUpdates(updates, `已确认 ${updates.length} 段素材为选用`);
});
$("#btnClearChk").addEventListener("click", () => {
  S.checked.clear();
  document.querySelectorAll(".fchk").forEach(c => { c.checked = false; });
  $("#chkCnt").textContent = "";
  $("#btnConfirm").disabled = true;
});
$("#chkAll").addEventListener("change", e => {
  /* 全选只作用于当前筛选可见的候选卡（选用的已定，不重复动） */
  const on = e.target.checked;
  document.querySelectorAll(".fcard").forEach(el => {
    const chk = el.querySelector(".fchk");
    if (!chk || chk.disabled) return;
    chk.checked = on;
    const fid = chk.dataset.fid;
    if (on) S.checked.add(fid); else S.checked.delete(fid);
  });
  $("#chkCnt").textContent = S.checked.size ? `已勾选 ${S.checked.size}` : "";
  $("#btnConfirm").disabled = !S.checked.size;
});

/* ================= 挂接弹层（多对多） ================= */
const overlay = $("#overlay"), linkModal = $("#linkModal");
function openLink(fid) {
  const f = (S.state?.footage || []).find(x => x.id === fid);
  if (!f) return;
  S.linkFid = fid;
  $("#linkTitle").textContent = `关联批注 — ${f.file.split("/").pop()}`;
  const wrap = $("#linkList");
  wrap.innerHTML = "";
  const anns = S.state?.annotations || [];
  if (!anns.length) {
    wrap.innerHTML = '<div class="btip">旁车里还没有呈现批注</div>';
  }
  for (const a of anns) {
    const row = document.createElement("label");
    row.className = "lrow";
    const on = (f.ann_ids || []).includes(a.id);
    row.innerHTML =
      `<input type="checkbox" value="${esc(a.id)}"` + (on ? " checked" : "") + ">"
      + `<span class="aid">${KIND_ICON[a.kind] || "🎬"} ${esc(a.id)}</span>`
      + `<span class="ltext">${a.quote ? `「${esc(a.quote)}」` : ""}`
      + `<i>${esc(a.kind === "ai" ? (a.ai_brief || a.ai_type || "AI 制作") : (a.shoot_hint || "人工拍摄"))}</i></span>`;
    wrap.appendChild(row);
  }
  linkModal.classList.add("on"); overlay.classList.add("on");
}
function closeLink() {
  linkModal.classList.remove("on"); overlay.classList.remove("on");
  S.linkFid = null;
}
$("#btnLinkClose").addEventListener("click", closeLink);
overlay.addEventListener("click", () => { closeLink(); closeAdd(); closePv(); });
$("#btnLinkSave").addEventListener("click", () => {
  if (!S.linkFid) return closeLink();
  const ids = [...$("#linkList").querySelectorAll("input:checked")]
    .map(x => x.value);
  postUpdates([{ footage_id: S.linkFid, ann_ids: ids, match: "manual" }],
    `已保存关联（${ids.length} 条批注）`);
  closeLink();
});

/* ================= 手动添加素材（P8）：浏览项目目录勾文件登记 =================
 * 素材没按命名约定拍回来时，人直接在面板里添加——不必跑素材回收.py。
 * 登记即进素材表（match=manual 候选），可顺手挂批注；重复文件幂等跳过。 */
const addModal = $("#addModal");
let addCur = null;                     // 当前浏览目录（服务端返回的规范路径）

function joinPath(dir, name) {
  return dir.replace(/[\\/]+$/, "") + "/" + name;
}
function addChips() {
  /* 挂接目标批注：默认勾当前筛选中的那条 */
  const wrap = $("#addAnns");
  const anns = S.state?.annotations || [];
  if (!anns.length) { wrap.textContent = "（旁车还没有呈现批注）"; return; }
  wrap.innerHTML = "";
  for (const a of anns) {
    const lb = document.createElement("label");
    lb.innerHTML = `<input type="checkbox" value="${esc(a.id)}"`
      + (a.id === S.selAnn ? " checked" : "") + `>${KIND_ICON[a.kind] || "🎬"} ${esc(a.id)}`;
    wrap.appendChild(lb);
  }
}
async function browseAdd(dir) {
  $("#addList").innerHTML = '<div class="btip">读取中…</div>';
  try {
    const d = await api("/api/browse" + (dir ? "?dir=" + encodeURIComponent(dir) : ""));
    addCur = d.cur;
    $("#addDir").value = d.cur;
    const wrap = $("#addList");
    wrap.innerHTML = "";
    if (d.parent) {
      const up = document.createElement("div");
      up.className = "dirrow";
      up.textContent = "📁 ..（上一级）";
      up.addEventListener("click", () => browseAdd(d.parent));
      wrap.appendChild(up);
    }
    for (const name of d.dirs) {
      const row = document.createElement("div");
      row.className = "dirrow";
      row.textContent = "📁 " + name;
      row.addEventListener("click", () => browseAdd(joinPath(d.cur, name)));
      wrap.appendChild(row);
    }
    for (const f of d.files) {
      const row = document.createElement("label");
      row.className = "frow";
      row.innerHTML = `<input type="checkbox" value="${esc(f.name)}">`
        + `<span class="fname">${esc(f.name)}</span>`
        + `<span class="fsize">${(f.size / 1048576).toFixed(1)} MB</span>`;
      wrap.appendChild(row);
    }
    if (!d.files.length && !d.dirs.length) {
      wrap.innerHTML = '<div class="btip">这个目录没有素材文件'
        + '（mp4/mov/avi/mkv/jpg/jpeg/png/webp）</div>';
    }
  } catch (e) {
    $("#addList").innerHTML = `<div class="btip">读取失败: ${esc(e.message)}</div>`;
  }
}
async function openAdd() {
  if (!S.project) { toast("先打开项目"); return; }
  S.addMode = "footage";
  $("#addTitle").textContent = "添加素材";
  $("#btnAddSave").textContent = "添加勾选文件";
  $("#addAnnsRow").hidden = false;
  addModal.classList.add("on"); overlay.classList.add("on");
  addChips();
  browseAdd(S.project);
}
function openRegister(zone) {
  /* 区头「＋登记成果」（S5-H）：勾盘上文件直接登记成当前 R 的成果条目 */
  if (!S.project) { toast("先打开项目"); return; }
  if (!S.selAnn) { toast("先在左列点选一条 R"); return; }
  S.addMode = "register";
  S.addZone = zone;
  S.checked.clear();
  $("#addTitle").textContent =
    `登记成果 → ${S.selAnn}（${zone === "approved" ? "成果区" : "暂存区"}）`;
  $("#btnAddSave").textContent = "登记勾选文件";
  $("#addAnnsRow").hidden = true;
  addModal.classList.add("on"); overlay.classList.add("on");
  browseAdd(S.project);
}
function closeAdd() {
  addModal.classList.remove("on"); overlay.classList.remove("on");
  S.addMode = "footage";
}
$("#btnAddFoot").addEventListener("click", openAdd);
$("#btnAddClose").addEventListener("click", closeAdd);
$("#btnAddGo").addEventListener("click", () => browseAdd($("#addDir").value));
$("#addDir").addEventListener("keydown", e => {
  if (e.key === "Enter") browseAdd($("#addDir").value);
});
$("#btnAddUp").addEventListener("click", () => {
  if (!addCur) return;
  const i = Math.max(addCur.lastIndexOf("\\"), addCur.lastIndexOf("/"));
  if (i > 3) browseAdd(addCur.slice(0, i));
});
$("#btnAddSave").addEventListener("click", async () => {
  const names = [...$("#addList").querySelectorAll("input:checked")]
    .map(x => x.value);
  if (!names.length) { toast("先勾选素材文件"); return; }
  const files = names.map(n => joinPath(addCur, n));
  if (S.addMode === "register") {
    // —— 登记成果模式：勾的文件逐个登记成当前 R 的成果条目（文件不动盘）
    try {
      const added = [];
      for (const f of files) {
        const r = await api("/api/deliv_register",
          { ann_id: S.selAnn, file: f, zone: S.addZone });
        S.state = r.state;
        added.push(r.added);
      }
      closeAdd();
      renderAll();
      toast(`已登记 ${added.length} 条成果 → ${S.selAnn}（`
        + `${S.addZone === "approved" ? "成果区" : "暂存区"}）`);
    } catch (e) {
      toast((e.status === 409 ? "写回被拒：" : "登记失败：") + e.message, true);
    }
    return;
  }
  const annIds = [...$("#addAnns").querySelectorAll("input:checked")]
    .map(x => x.value);
  try {
    const r = await api("/api/footage/add", { files, ann_ids: annIds });
    S.state = r.state;
    closeAdd();
    await loadProbe();
    renderAnn(); renderFootage();
    const skip = (r.skipped || []).map(s => `${s.file}（${s.reason}）`).join("、");
    if (r.added.length)
      toast(`已添加 ${r.added.length} 段素材` + (skip ? "；跳过: " + skip : ""));
    else if (skip)
      toast("没有新增——" + skip, true);
    else
      toast("没有可添加的文件", true);
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "添加失败：") + e.message, true);
  }
});

/* ================= 素材预览（P12） =================
 * /media 直连本地文件（Range/206，视频可拖进度条）；预览列表 = 当前筛选内素材，
 * ←/→ 或按钮连续看——挑素材不用一张张点开。 */
const previewModal = $("#previewModal");
let pvList = [], pvIdx = 0;
const mediaUrl = f => "/media?file=" + encodeURIComponent(f.file);
const isVideoFile = f => /\.(mp4|mov|mkv|avi)$/i.test(f.file);
const isAudioFile = f => /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(f.file);  // 纯音频口播段

function openPreview(fid) {
  pvList = footList();
  if (!pvList.length) { toast("素材表是空的"); return; }
  const i = pvList.findIndex(f => f.id === fid);
  pvIdx = i >= 0 ? i : 0;
  previewModal.classList.add("on"); overlay.classList.add("on");
  renderPv();
}
function openDelivPreview(d) {
  /* 成果小样预览（S4）：复用素材预览弹层，单条列表 */
  pvList = [{ id: d.id, file: d.file }];
  pvIdx = 0;
  previewModal.classList.add("on"); overlay.classList.add("on");
  renderPv();
}
function renderPv() {
  const f = pvList[pvIdx];
  if (!f) return closePv();
  $("#pvTitle").textContent = `预览 ${f.id}（${pvIdx + 1}/${pvList.length}）`;
  $("#pvBody").innerHTML = isVideoFile(f)
    ? `<video controls preload="metadata" src="${mediaUrl(f)}"></video>`
    : isAudioFile(f)   // 口播 mp3 等纯音频：<audio> 才能播（<img> 解不出、<video> 无画面）
    ? `<audio controls preload="metadata" src="${mediaUrl(f)}"></audio>`
    : `<img src="${mediaUrl(f)}" alt="">`;
  $("#pvCap").textContent = f.file
    + " ｜ Esc 关闭，←/→ 在当前筛选内连续看";
  // 📸截此帧只在「素材表里的视频」上可用——成果/附图预览不给截
  $("#btnPvShot").hidden =
    !(isVideoFile(f) && (S.state?.footage || []).some(x => x.id === f.id));
}
function closePv() {
  previewModal.classList.remove("on"); overlay.classList.remove("on");
  $("#pvBody").innerHTML = "";           // 清掉 <video> 停止播放
}
$("#btnPvClose").addEventListener("click", closePv);
/* 📸截此帧（工作台 2.0）：当前画面 → canvas → PNG → 直接附为该素材的批注附图
 * （立即落盘：发现问题帧一键定案，不用再手动截图粘贴） */
$("#btnPvShot").addEventListener("click", () => {
  const f = pvList[pvIdx];
  const v = $("#pvBody video");
  if (!f || !v || !v.videoWidth) { toast("没有可截的视频画面"); return; }
  const c = document.createElement("canvas");
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext("2d").drawImage(v, 0, 0);
  c.toBlob(blob => {
    if (!blob) { toast("截图失败"); return; }
    uploadNoteImg(f.id, blob, "png", true);
    closePv();
  }, "image/png");
});
$("#btnPvPrev").addEventListener("click", () => {
  if (!pvList.length) return;
  pvIdx = (pvIdx - 1 + pvList.length) % pvList.length;
  renderPv();
});
$("#btnPvNext").addEventListener("click", () => {
  if (!pvList.length) return;
  pvIdx = (pvIdx + 1) % pvList.length;
  renderPv();
});
document.addEventListener("keydown", e => {
  if (!previewModal.classList.contains("on")) return;
  if (e.key === "ArrowLeft") $("#btnPvPrev").click();
  else if (e.key === "ArrowRight") $("#btnPvNext").click();
  else if (e.key === "Escape") closePv();
});
/* 全局兜底粘贴（工作台 2.0）：批注编辑开着时，不管焦点在哪，贴图都能附上；
 * 编辑没开则给指路 toast——不抢正常文本粘贴 */
document.addEventListener("paste", e => {
  const items = [...(e.clipboardData?.items || [])]
    .filter(i => i.type.startsWith("image/"));
  if (!items.length) return;
  const open = document.querySelector(".enote-in.on");
  const fid = open?.closest(".fcard")?.dataset.fid;
  if (!fid) {
    e.preventDefault();
    toast("贴图要有个去处：先点开素材卡的 ✂️批注再贴（或用预览里的 📸截此帧）", true);
    return;
  }
  e.preventDefault();
  for (const it of items) {
    const blob = it.getAsFile();
    if (!blob) continue;
    uploadNoteImg(fid, blob,
      (it.type.split("/")[1] || "png").replace("jpeg", "jpg"));
  }
});

/* ================= 缺拍清单 ================= */
const missingModal = $("#missingModal");
async function showMissing() {
  if (!S.project) { toast("先打开项目"); return; }
  missingModal.classList.add("on"); overlay.classList.add("on");
  $("#missingBody").innerHTML = '<div class="btip">读取中…</div>';
  try {
    const d = await api("/api/missing");
    $("#missingTitle").textContent =
      `缺拍清单（${d.missing_count}/${d.total_annotations}）`;
    if (!d.missing_count) {
      $("#missingBody").innerHTML =
        '<div class="btip">不缺——每条呈现批注都有素材关联 🎉</div>';
      return;
    }
    const tb = document.createElement("table");
    tb.innerHTML = "<thead><tr><th>id</th><th>类型</th><th>引文/要求</th></tr></thead><tbody></tbody>";
    const body = tb.querySelector("tbody");
    for (const m of d.missing) {
      const tr = document.createElement("tr");
      tr.innerHTML =
        `<td class="aid">${KIND_ICON[m.kind] || "🎬"} ${esc(m.id)}</td>`
        + `<td>${esc(m.kind === "ai" ? `AI·${m.ai_type || "?"}` : "人工")}</td>`
        + `<td>${m.quote ? `「${esc(m.quote)}」` : ""}`
        + `${esc(m.kind === "ai" ? (m.ai_brief || "") : (m.shoot_hint || ""))}</td>`;
      body.appendChild(tr);
    }
    const wrap = $("#missingBody");
    wrap.innerHTML = "";
    wrap.appendChild(tb);
    wrap.dataset.md = buildMissingMd(d.missing);   // 复制按钮取这份
  } catch (e) {
    $("#missingBody").innerHTML = `<div class="btip">读取失败: ${esc(e.message)}</div>`;
  }
}
function buildMissingMd(miss) {
  const L = ["# 缺拍清单", "",
    `> 有呈现批注、无素材关联的 ${miss.length} 条——照此补拍/补制，`,
    "> 素材命名带上批注 id（如 R03_开机仰角.mp4）回来跑 素材回收.py 即自动挂接。", ""];
  for (const m of miss) {
    let l = `- **${m.id}**（${m.kind === "ai" ? `AI 制作·${m.ai_type || "其他"}` : "人工拍摄"}）`;
    if (m.quote) l += `「${m.quote}」`;
    if (m.kind === "ai" && m.ai_brief) l += ` 指令：${m.ai_brief}`;
    if (m.kind === "manual" && m.shoot_hint) l += ` 拍什么：${m.shoot_hint}`;
    L.push(l);
  }
  return L.join("\n");
}
$("#btnMissing").addEventListener("click", showMissing);
$("#btnMissingClose").addEventListener("click", () => {
  missingModal.classList.remove("on"); overlay.classList.remove("on");
});
$("#btnCopyMissing").addEventListener("click", async () => {
  const md = $("#missingBody").dataset.md || "";
  if (!md) { toast("没有可复制的缺拍清单"); return; }
  try {
    await navigator.clipboard.writeText(md);
    setStatus("缺拍清单已复制 → 去对话粘贴给 AI / 带去拍摄");
  } catch (e) {
    toast("复制失败: " + e.message, true);
  }
});

/* ================= 任务区（S2-D）：补制任务 + 剪辑交接 ================= */
function renderTasks() {
  const tasks = S.state?.tasks || [];
  $("#taskCnt").textContent = tasks.length ? `${tasks.length} 条` : "";
  const wrap = $("#taskList");
  if (!S.project) {
    wrap.innerHTML = '<div class="ttip">先打开项目，再点「生成补制任务」</div>';
    return;
  }
  if (!tasks.length) {
    wrap.innerHTML = '<div class="ttip">还没有补制任务——点「生成补制任务」'
      + "按呈现批注生成（AI 批注→对应工具；没挂素材的人工批注→补拍）</div>";
    return;
  }
  wrap.innerHTML = "";
  const section = (label, list, tip) => {
    /* S4：AI 制作 / 本人拍摄 两组表达——天然可并行，不排序强依赖 */
    if (!list.length) return;
    const h = document.createElement("div");
    h.className = "tgroup";
    h.innerHTML = `<strong>${label}</strong><span class="cnt">${tip}</span>`;
    wrap.appendChild(h);
    for (const t of list) {
      const row = document.createElement("div");
      row.className = "trow" + (t.state === "done" ? " done" : "");
      row.innerHTML =
        `<span class="ticon" title="${esc(t.type)}">${TASK_ICON[t.type] || "❓"}</span>`
        + `<span class="tref" title="对应呈现批注">${esc(t.ref)}</span>`
        + `<span class="ttype">${esc(t.type)}</span>`
        + `<span class="ttool" title="工具挂靠——这个任务由 media 技能栈的哪个工具执行">🔧 `
        + esc(TASK_TOOL[t.type] || "按指令自选工具") + "</span>"
        + taskStateBadge(t.state)
        + (t.output
            ? `<span class="tout" title="产物相对路径">${esc(t.output)}</span>`
            : '<span class="tout none">产物未回填</span>')
        + (t.note ? `<span class="tnote" title="备注">${esc(t.note)}</span>` : "");
      wrap.appendChild(row);
    }
  };
  section("🤖 AI 制作", tasks.filter(t => t.type !== "reshoot"),
    "可与拍摄并行——各自完成即挂回");
  section("🎥 本人拍摄", tasks.filter(t => t.type === "reshoot"),
    "照缺拍清单去拍");
  // —— S5 认可率：成果区有定稿段的批注 / 总批注（生成剪映草稿的前置提示）
  const anns = S.state?.annotations || [];
  const ready = anns.filter(a => (S.state?.deliverables || [])
    .some(d => d.ann_id === a.id && d.zone === "approved")).length;
  $("#readyRate").textContent = anns.length ? `认可 ${ready}/${anns.length}` : "";
}

$("#btnGenTasks").addEventListener("click", async () => {
  if (!S.project) { toast("先打开项目"); return; }
  try {
    const r = await api("/api/tasks/generate", {});
    S.state = r.state;
    renderTasks(); renderAnn();
    toast(r.added_count
      ? `新增 ${r.added_count} 条补制任务（共 ${r.tasks.length} 条）`
      : "无新增——补制任务已全部生成过（幂等）");
  } catch (e) {
    toast((e.status === 409 ? "写回被拒：" : "生成失败：") + e.message, true);
  }
});

$("#btnCompile").addEventListener("click", async () => {
  if (!S.project) { toast("先打开项目"); return; }
  try {
    const r = await api("/api/handoff/compile", {});
    toast(`已编译剪辑交接 → ${r.dir}（复制素材 ${(r.copied || []).length} 段 · `
      + `缺口 ${r.missing_count} 条）`);
  } catch (e) {
    toast((e.status === 409 ? "编译被拒：" : "编译失败：") + e.message, true);
  }
});

/* 生成剪映草稿（S5）：纯成果区——只进认可的定稿段，按 R 序拼进剪映 */
$("#btnJyDraft").addEventListener("click", async () => {
  if (!S.project) { toast("先打开项目"); return; }
  const anns = S.state?.annotations || [];
  const approved = (S.state?.deliverables || [])
    .filter(d => d.zone === "approved");
  if (!approved.length) {
    toast("成果区是空的——在批注的暂存区 ✓认可（口播段素材卡「✓进成果区」）");
    return;
  }
  const missing = anns.filter(a => !approved.some(d => d.ann_id === a.id))
    .map(a => a.id);
  const hint = missing.length
    ? `⚠ ${missing.length} 条 R 还没认可（${missing.join(" ")}）——草稿缺这些槽位，之后补认可重新生成即可`
    : "成果区全员认可 ✓";
  if (!confirm(`把成果区 ${approved.length} 段按 R 序拼成剪映草稿？\n`
    + `${hint}\n只进认可的成果段（纯成果区）；每段开头 2 秒 Rxx 标签纯导航可删`
    + `（读回识别靠源文件路径，删标签不疼）。\n`
    + "剪映里删完跑「📖读回草稿」拼回暂存继续加工；同名旧稿被改过自动落 v2。")) return;
  try {
    const r = await api("/api/jy_draft", {});
    setStatus(`🎬 草稿「${r.name}」已生成：${r.clips_count} 段 · 约 `
      + `${fmtDur(r.duration_s)} ｜ ${r.draft_path}`);
    toast(`剪映草稿「${r.name}」已生成——打开剪映精剪，改完回来点「📖读回草稿」`
      + (r.warnings && r.warnings.length ? `（⚠ ${r.warnings.length} 条提醒，详见服务端控制台）` : ""));
  } catch (e) {
    toast((e.status === 409 ? "生成被拒：" : "生成失败：") + e.message, true);
  }
});

/* 📖读回草稿（S5）：剪映删减结构按源路径拼回暂存区——三区闭环的回程轨 */
$("#btnReadback").addEventListener("click", async () => {
  if (!S.project) { toast("先打开项目"); return; }
  if (!(S.state?.deliverables || []).some(d => d.zone === "approved")) {
    toast("成果区是空的——先认可出草稿，才有得读回"); return;
  }
  if (!confirm("📖读回草稿：解析剪映里的删减结构，每条 R 幸存的段落拼回暂存区。\n"
    + "识别只靠源文件路径（隐形、你删不断）；Rxx 小字标签删了不疼。\n"
    + "整段删掉的 R 会列出来，不会静默丢。继续？")) return;
  setStatus("📖 正在读回草稿（抽段重渲中，可能要一会儿）…");
  try {
    const r = await api("/api/draft_readback", {});
    S.state = r.state;
    const parts = [];
    if (r.rebuilt.length) parts.push(`重拼 ${r.rebuilt.map(x => x.ann_id).join(" ")}`);
    if (r.untouched.length) parts.push(`未动 ${r.untouched.join(" ")}`);
    if (r.deleted.length) parts.push(`⚠整段被删 ${r.deleted.join(" ")}`);
    toast(`读回完成：${parts.join(" ｜ ") || "草稿里各 R 都没动"}`
      + (r.mounted && r.mounted.length
          ? "——读回产物已进批注的暂存区，验收满意再 ✓认可" : ""));
    setStatus(`📖 读回完成（${r.draft}）`);
    renderAll();
  } catch (e) {
    setStatus("");
    toast((e.status === 409 ? "读回被拒：" : "读回失败：") + e.message, true);
  }
});

/* ================= 成果区（S5：只显认可的定稿段） =================
 * 全局横条只放 zone=approved 的成果（按批注聚合显最新一条，卡上可 ↩退回暂存）；
 * 暂存迭代在各批注的三区视图里验收——历史全量在旁车 deliverables。 */
function renderDeliv() {
  const zone = $("#delivzone");
  const all = S.state?.deliverables || [];
  const ds = all.filter(d => d.zone === "approved");
  if (!S.project || !all.length) { zone.hidden = true; return; }
  zone.hidden = false;
  const stagedCnt = all.length - ds.length;
  $("#delivCnt").textContent = `${ds.length} 条`
    + (stagedCnt ? `（另有暂存 ${stagedCnt} 条在各批注里验收）` : "");
  const latest = {};
  for (const d of ds) latest[d.ann_id] = d;
  const row = $("#delivRow");
  row.innerHTML = "";
  if (!ds.length) {
    const t = document.createElement("span");
    t.className = "cnt";
    t.textContent = "还没有认可的成果——点批注进三区视图，在暂存区挑满意的 ✓认可";
    row.appendChild(t);
    return;
  }
  for (const aid of Object.keys(latest).sort()) {
    const d = latest[aid];
    const card = document.createElement("div");
    card.className = "dcard";
    card.innerHTML =
      `<span class="aid">${esc(aid)}</span>`
      + `<span class="badge b-sel">${esc(DELIV_KIND[d.kind] || d.kind)}</span>`
      + `<span class="dfile" title="${esc(d.file)}｜${esc(d.note || "")}">`
      + `${esc(d.file.split("/").pop())}</span>`;
    const btn = document.createElement("button");
    btn.className = "act-dv";
    btn.textContent = "▶看";
    btn.title = "预览成果（定稿段直连播放）";
    btn.addEventListener("click", () => openDelivPreview(d));
    card.appendChild(btn);
    const back = document.createElement("button");
    back.className = "act-zone back";
    back.textContent = "↩退回";
    back.title = "反悔了——退回暂存区继续改（草稿生成前都留活口）";
    back.addEventListener("click", () => setDelivZone(d, "staged"));
    card.appendChild(back);
    row.appendChild(card);
  }
}

/* ================= 渲染总入口 / 启动 ================= */
function renderAll() {
  renderAnn(); renderFootage(); renderTasks(); renderCutbar(); renderDeliv();
}

(async function init() {
  /* 服务端内存里若还留着上次打开的项目，静默接回来 */
  try {
    const d = await api("/api/project");
    if (d.project_root) {
      $("#projInput").value = d.project_root;
      await openProject(d.project_root);
    }
  } catch (e) { /* 服务端没项目就停在空态 */ }
})();
