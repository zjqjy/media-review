// 步骤 7｜看「Staged Packages」队列（判断发布是不是卡在暂存审批里）
//
// 用在哪一步：npm publish 返回了 202 / 之后查不到版本 / 重试报 409 staged 时。
//
// 关键认知（实测）：
//   409 "Cannot publish over previously staged version" 里的 staged 只是 npm 内部中间态用词，
//   这个页面经常显示 "There are no package versions waiting for review."（队列是空的）。
//   所以**不要**以为要你去点什么审批 —— 通常只是异步落地延迟，等 1~5 分钟。
//
// 预期输出：
//   - "There are no package versions waiting for review." → 没有待审，去看 08 的版本页
//   - 列出版本行 → 确实暂存了，按页面提示处理

const USER = "zoujinqiang"; // ← 你的 npm 用户名

const task = await taskSpace("npm staged");
const page = (await task.pages())[0] ?? (await task.newPage());
await page.goto(`https://www.npmjs.com/settings/${USER}/staged-packages`);
await page.waitForLoadState("load");
await page.waitForTimeout(2000);

const txt = await page.evaluate(() => document.body.innerText || "");
const i = txt.indexOf("Staged Packages");
const section = i >= 0 ? txt.slice(i, i + 800) : txt.slice(0, 800);
const empty = /no package versions waiting/i.test(section);

console.log(section.replace(/\n{2,}/g, "\n"));
console.log("\n结论:", empty ? "队列为空（不是审批卡住，多半是异步延迟）" : "有暂存版本，按行处理");