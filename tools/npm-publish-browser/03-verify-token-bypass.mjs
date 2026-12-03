// 步骤 3｜复核 token 是否真的带上了 bypass 2FA
//
// 用在哪一步：02 建完 token 之后，**必做**。因为 bypass 勾选可能被服务端静默改回。
//
// 预期输出：
//   { bypass: true }   ← 只有这样，npm publish 才不会 403
//   { bypass: false }  ← token 白建了，回 02 重来（先确认账号 2FA 已开）
//
// 附带读到的信息：token 名、包范围、有效期

const USER = "zoujinqiang";                 // ← 你的 npm 用户名
const TOKEN_ID = "43d2f557-3766-4e96-923b-dc1691f23095"; // ← 改成你的 token 详情页 id
// 拿 id 的办法：打开 /settings/<user>/tokens，点 token 名，地址栏末段就是 id

const task = await taskSpace("npm token verify");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/settings/${USER}/tokens/granular-access-tokens/${TOKEN_ID}`);
await page.waitForLoadState("load");
await page.waitForTimeout(1500);

const info = await page.evaluate(() => {
  const cb = document.querySelector('input[name="bypass2FA"]');
  const txt = document.body.innerText || "";
  const grab = (re) => (txt.match(re) || [])[1] || null;
  return {
    bypass: cb ? cb.checked : null,
    packagesLine: grab(/(read and write\s*access\s*to\s*[^\n]+)/i),
    expires: grab(/Expires\s*on\s*([^\n]+)/i),
  };
});

console.log(info);
if (info.bypass !== true) {
  console.log("⚠ bypass 未勾上 → 账号 2FA 大概率没生效，跑 06-list-2fa-methods.mjs 自查");
}