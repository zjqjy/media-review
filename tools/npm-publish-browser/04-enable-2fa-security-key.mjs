// 步骤 4｜把 2FA 配置向导走到"需要真人操作"的那一刻，然后把浏览器交还给人
//
// 用在哪一步：账号首次开 2FA。
//
// 为什么必须交还给人：
//   WebAuthn（安全密钥 / Windows Hello / Passkey）需要浏览器 ↔ 操作系统的原生桥接。
//   自动化会话里这个桥接会被吞掉，实测 navigator.credentials.create() 直接抛
//   NotAllowedError（"operation either timed out or was not allowed"），
//   页面最终显示 "Device registration failed"。
//   注意：PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable() 仍返回 true，
//   所以别以为"机器不支持"——是会话不让弹。
//
// 流程：
//   本脚本把页面开到输入密钥名那一步 → handOff() 交还控制权 → 你手动点
//   "Add security key" 并在 Windows Hello 弹窗里验证 → 回来说一声，用 09 脚本接管。
//
// 预期输出（人工完成后自查）：06-list-2fa-methods.mjs 能列出密钥名 + 创建时间

const USER = "zoujinqiang"; // ← 你的 npm 用户名
const KEY_NAME = "my-windows-hello"; // 自定义，之后在设备列表里靠它认

const task = await taskSpace("npm 2fa setup");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/settings/${USER}/tfa`);
await page.waitForLoadState("load");
await page.waitForTimeout(1500);

// 选安全密钥 → 继续
await page.click('loc=css:input[name="type"]', { label: "select security key" });
await page.click('loc=role:button[name="Continue"]', { label: "continue" });
await page.waitForTimeout(2000);

// 填密钥名（此时还不要点 Add security key——最后一下必须真人点）
const hasNameBox = await page.evaluate(() => Boolean(document.querySelector('input[name="nickname"]')));
if (hasNameBox) {
  await page.fill('loc=css:input[name="nickname"]', KEY_NAME);
  console.log("✅ 已到「Add security key」这一步，密钥名已填好");
} else {
  console.log("⚠ 没看到密钥名输入框，当前页面文本：",
    (await page.evaluate(() => document.body.innerText || "")).slice(0, 300));
}

// 交还控制权：剩下最后一下（点按钮 + Windows Hello 验证）必须真人做
await task.handOff();
console.log("👉 已交还浏览器控制权。请在窗口里点「Add security key」并完成 Windows Hello 验证。");
console.log("   完成后用 06-list-2fa-methods.mjs 验收，再用 09-handoff-resume.mjs 接管继续。");