// 步骤 6｜自查 2FA 到底注册了哪些方式（最可靠的"真的开了吗"判据）
//
// 用在哪一步：
//   - 开完 2FA 后验收
//   - 遇到 "bypass 勾不上 / 发布 403" 时先跑这个，别猜
//
// 为什么用它：只看"我点过按钮了"没有意义。这个页面列出的东西才是服务端认为你有的。
//
// 预期输出（至少一条 Security Key）：
//   Manage Security Keys
//   Security Key | Created | Remove
//   我的电脑      | 5 minutes ago | ×
//
// 如果这里为空 → 2FA 没开成，bypass token 一定无效（回去跑 04）

const USER = "zoujinqiang"; // ← 你的 npm 用户名

const task = await taskSpace("npm 2fa list");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/settings/${USER}/tfa/list`);
await page.waitForLoadState("load");
await page.waitForTimeout(1500);

const txt = await page.evaluate(() => document.body.innerText || "");
const i = txt.indexOf("Manage Security Keys");
const section = i >= 0 ? txt.slice(i, i + 600) : txt.slice(0, 600);

// 粗略统计：区块内除表头外的数据行
const keys = section.split("\n").map((s) => s.trim()).filter(Boolean);
const hasKey = /Security Key/i.test(section) && keys.length > 3;

console.log(section.replace(/\n{2,}/g, "\n"));
console.log("\n结论:", hasKey ? "✅ 已有安全密钥，2FA 已生效" : "❌ 没有任何 2FA 方式，bypass token 无效");