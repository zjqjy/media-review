// 步骤 5｜打开「写操作强制 2FA」偏好
//
// 用在哪一步：2FA 启用之后、建 token 之前/之后都行。
// 作用：让 npm 在写操作（发布）时要求 2FA —— 官方推荐设置，也是 bypass token 的配套前提之一。
//
// 坑（实测）：
//   勾选后必须立刻点 Update Preferences，两步之间别穿插别的操作，否则勾选态会被表单重置。
//   第一次点保存时如果复选框读回来是 false，再点一次即可（脚本已做二次尝试）。
//
// 预期输出：页面出现 alert "Two-factor authentication options saved successfully."

const USER = "zoujinqiang"; // ← 你的 npm 用户名

const task = await taskSpace("npm 2fa prefs");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/settings/${USER}/tfa`);
await page.waitForLoadState("load");
await page.waitForTimeout(1500);

const SEL = 'input[aria-label="Require two-factor authentication for write actions"]';

async function checkAndSave() {
  await page.evaluate((s) => document.querySelector(s).scrollIntoView({ block: "center" }), SEL);
  await page.waitForTimeout(300);
  const box = await page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, SEL);
  await page.mouse.click(box.x, box.y, { label: "toggle write-2fa" });
  await page.waitForTimeout(300);
  await page.click('loc=role:button[name="Update Preferences"]', { label: "save prefs" });
  await page.waitForTimeout(2000);
  return page.evaluate((s) => document.querySelector(s)?.checked === true, SEL);
}

let ok = await checkAndSave();
if (!ok) ok = await checkAndSave(); // 二次尝试（首次可能被表单重置）

const alerts = await page.evaluate(() =>
  [...document.querySelectorAll('[role="alert"], [class*="alert"]')]
    .map((a) => a.innerText?.slice(0, 120)).filter(Boolean));

console.log({ requirementChecked: ok, alerts });