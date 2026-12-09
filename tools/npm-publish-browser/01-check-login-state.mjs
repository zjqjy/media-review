// 步骤 1｜探测登录态：打开 npm 设置页，判断浏览器里是否已登录
//
// 用在哪一步：npm 账号注册完之后、开始建 token 之前，先确认这个浏览器是"已登录"状态。
// 为什么会需要：npm login 的网页授权流会落到 /login?next=/login/cli/<session>，
//   如果浏览器没登录，你只会看到 Sign In 表单，点完也没用。
//
// 预期输出：
//   - 已登录 → 页面出现 Settings 侧边栏（Profile / Packages / Account / Access Tokens）
//   - 未登录 → 打印 "SIGN IN FORM"（此时需要人工登录，见 09-handoff-resume.mjs）
//
// 用法（PowerShell）：
//   ego-browser nodejs -e "await import('file:///D:/.../01-check-login-state.mjs')"
// 注意：需要 Full Access 运行（ego_cli bootstrap 连不上会报 Failed to connect）

const USER = "zoujinqiang"; // ← 换成你的 npm 用户名

const task = await taskSpace("npm settings probe");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/settings/${USER}/tokens`);
await page.waitForLoadState("load");
await page.waitForTimeout(1500);

const txt = await page.evaluate(() => document.body.innerText || "");
const loggedIn = /Access Tokens/i.test(txt) && !/^Sign In$/im.test(txt.slice(0, 400));

console.log({
  taskSpaceId: task.spaceId,
  page: page.label,
  url: await page.url(),
  loggedIn,
  verdict: loggedIn ? "已登录" : "SIGN IN FORM（需人工登录）",
});