// 步骤 2｜建 granular access token（带 bypass 2FA）——发布用的凭证
//
// 用在哪一步：账号【已经开通 2FA】之后。顺序不能反，见文件顶部"前提"。
//
// 前提（硬性）：
//   - 账号必须已启用 2FA。否则 bypass 勾选会被服务端静默改回，
//     你拿到的是一个"看起来勾了、实际不生效"的 token，发布永远 403。
//   - 自查：先把 06-list-2fa-methods.mjs 跑一遍，能列出安全密钥才算开成。
//
// 填的每一项及其原因：
//   tokenName       任意唯一名，便于日后在 token 列表里认出
//   bypass2FA       ★核心项：让 CLI 免人工 2FA 就能发布
//   Permissions     "Read and write (publish and stage)"：要发布，不能选 read only / stage only
//   Select packages "All packages"：不选会报 "You must select at least one package or scope."
//   Expiration      写权限 token 默认 7 天（上限 90），短期最安全
//
// 预期输出：
//   { token: 'npm_xxx...', length: 40 }
//   token 只显示这一次，立刻写进 ~/.npmrc（一行一条，别拼行）：
//     //registry.npmjs.org/:_authToken=npm_xxx...
//
// 失败怎么办：
//   - bypass 勾不上（input 事件里 checked 又变 false）→ 账号 2FA 未生效，回去开 2FA
//   - 报 "You must select at least one package or scope." → All packages 没选上（元素可能在视口外，本脚本已处理）

const USER = "zoujinqiang";     // ← 你的 npm 用户名
const TOKEN_NAME = "reserve-publish";
const DESCRIPTION = "Placeholder publishes, 7 days.";

const task = await taskSpace("npm granular token");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/settings/${USER}/tokens/granular-access-tokens/new`);
await page.waitForLoadState("load");
await page.waitForTimeout(1500);

// 1) 基础字段
await page.fill('loc=css:input[name="tokenName"]', TOKEN_NAME);
await page.fill('loc=css:textarea[name="tokenDescription"]', DESCRIPTION);

// 2) bypass 2FA：先滚进视口再点（元素常在视口外，直接 click 会点空）
async function clickInView(selector) {
  await page.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: "center" }), selector);
  await page.waitForTimeout(300);
  const box = await page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, selector);
  await page.mouse.click(box.x, box.y, { label: `click ${selector}` });
  await page.waitForTimeout(600);
}

await clickInView('input[name="bypass2FA"]');
const bypassOn = await page.evaluate(() => document.querySelector('input[name="bypass2FA"]')?.checked === true);
if (!bypassOn) {
  throw new Error("bypass 2FA 勾不上 → 账号 2FA 未生效，先开 2FA 再回来");
}

// 3) 权限与包范围（用可见文本定位，比 ref 稳，ref 会随重渲染失效）
await page.click('text="Read and write (publish and stage)"', { label: "permissions: read+write" });
await page.waitForTimeout(400);
await page.click('text="All packages"', { label: "packages: all" });
await page.waitForTimeout(600);

// 4) 确认摘要（"This token will: read and write access to all packages"）再生成
const summary = await page.evaluate(() => {
  const m = (document.body.innerText || "").match(/This token will:[\s\S]{0,220}/);
  return m ? m[0] : "(未读到摘要)";
});
console.log("摘要:", summary.replace(/\s+/g, " ").slice(0, 200));

await page.click('loc=role:button[name="Generate token"]', { label: "generate token" });
await page.waitForTimeout(3000);

// 5) 抓 token（生成后只显示一次）
const snap = await page.snapshot({ scope: "full_page" });
const m = snap.match(/npm_[A-Za-z0-9]{30,}/);
if (!m) {
  console.log("页面片段（排查用）:", snap.slice(0, 800));
  throw new Error("没抓到 token：确认是否仍在新建页（可能有校验未过）");
}
console.log(JSON.stringify({ token: m[0], length: m[0].length }, null, 2));