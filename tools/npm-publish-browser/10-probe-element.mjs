// 工具｜页面结构探针（调试"点不到/点了没反应"时用）
//
// 用在哪一步：写新脚本、或选择器失效时。比反复试选择器快得多。
//
// 三件事：
//   1. 打印语义快照（带 ref=NN），用来定位元素
//   2. 元素是否真的在视口内（elementFromPoint 命中自己吗）—— 不在视口内的话，
//      选择器点击会"成功"但点在空处（实测踩过：y≈805 / 视口高 764）
//   3. 元素的事件序列（click → input → change 里 checked 的变化）——
//      如果 click 时 true、input 时又 false，说明是站点/服务端把它改回去了，
//      不是点击没生效。这个判据能省掉大量瞎试。
//
// 参数：SELECTOR 换成你要查的元素

const SELECTOR = 'input[name="bypass2FA"]'; // ← 要探查的元素

const task = await taskSpace("npm probe");
const page = (await task.pages())[0] ?? (await task.newPage());
console.log("当前页:", await page.url());

// 1) 语义快照（截一段即可，整页可能很长）
const snap = await page.snapshot({ scope: "full_page" });
console.log("\n=== 快照片段 ===");
console.log(snap.slice(0, 2000));

// 2) 视口内命中检测
const hit = await page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return { found: false };
  const r = el.getBoundingClientRect();
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const top = document.elementFromPoint(cx, cy);
  return {
    found: true,
    rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    viewport: { w: innerWidth, h: innerHeight },
    inViewport: cy >= 0 && cy <= innerHeight,
    hitSelf: top === el,
    hitTag: top ? top.tagName : null,
  };
}, SELECTOR);
console.log("\n=== 命中检测 ===", hit);

// 3) 事件序列探针（挂上后自己去点，再读 __evLog）
const hooked = await page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return "元素不存在";
  window.__evLog = [];
  ["click", "input", "change"].forEach((t) =>
    el.addEventListener(t, () => window.__evLog.push({ t, checked: el.checked }), true));
  return "已挂钩子：现在去点击它，然后跑下面的读取";
}, SELECTOR);
console.log("\n", hooked);
console.log("读取事件序列：await page.evaluate(() => window.__evLog)");