// 步骤 8｜在包版本页确认版本是否真的上线（比 registry API 更早刷新）
//
// 用在哪一步：npm publish 打印了 "+ pkg@ver" 之后。**这是判断发布成功的权威依据**。
//
// 为什么要用网页而不是 API：
//   实测 PUT 返回 202（异步接收）后，registry API / npm view / tarball 可能还是 404 或旧值，
//   而网页的版本列表已经能看到新版本、状态 Published。
//   顺序通常是：网页先可见 → 几分钟后 API 才一致。
//
// 预期输出（关键三行）：
//   dsh-xxx  0.4.0 • Public • Published a few seconds ago
//   Version  Tag
//   0.4.0    latest
//
// 参数：PKG 改成你的包名

const PKG = "dsh-deepboard"; // ← 你的包名

const task = await taskSpace("npm pkg versions");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/package/${PKG}?activeTab=versions`);
await page.waitForLoadState("load").catch(() => {}); // 该页偶发加载超时，忽略继续
await page.waitForTimeout(3000);

const txt = await page.evaluate(() => document.body.innerText || "");
const head = (txt.match(new RegExp(PKG + "[\\s\\S]{0,120}")) || [txt.slice(0, 200)])[0];
const versions = [...txt.matchAll(/^(\d+\.\d+\.\d+(?:-[\w.]+)?)\s+(Published|latest|Unpublished)/gm)]
  .map((m) => `${m[1]} → ${m[2]}`);

console.log("页头:", head.replace(/\s+/g, " ").slice(0, 160));
console.log("版本:", versions.length ? versions.join(" | ") : "(未解析到，打印原文)");
if (!versions.length) console.log(txt.slice(0, 800));