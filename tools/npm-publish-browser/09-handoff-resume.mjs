// 步骤 9｜把控制权交还给人 / 人做完后接管回来（模板）
//
// 用在哪一步：任何需要真人介入的环节——登录、验证码、WebAuthn 安全密钥、人机验证。
//
// 两段代码，分开跑（不要写成同一轮）：
//   A. handOff()          → 交还控制权，Agent 的浏览器命令随即全部暂停
//   B. takeOverTaskSpace() → 用户说"好了/继续"之后，接管同一个 task space
//
// 纪律（踩过的坑）：
//   - handOff 之后**不要自己去抢**控制权，会报 "Control of this task space is with the user"，
//     这是硬停止，不是重试就能过。
//   - 同一个 task space 可以跨多轮复用；不要为同一个目标反复新建 space。
//   - 收尾用 task.finish({ keep: [] })；若还有你自己开的标签页想留给人看，用 keep: ['p1']。

// ───────── A. 交还控制权（需要真人操作时） ─────────
export async function handoff(spaceName = "npm manual step") {
  const task = await taskSpace(spaceName);
  const page = (await task.pages())[0];
  console.log("当前页:", page ? await page.url() : "(无)");
  await task.handOff();
  console.log("👉 已交还。请人工完成后，再来跑 B 段接管。");
}

// ───────── B. 接管回来（人做完之后） ─────────
export async function resume(spaceId) {
  const task = await takeOverTaskSpace(spaceId);
  const page = (await task.pages())[0] ?? (await task.newPage());
  console.log("已接管, 当前页:", await page.url());
  return { task, page };
}

// 用法：
//   A 段：改成直接调 handoff("你的 space 名")
//   B 段：先跑 `const t = await listTaskSpaces()` 拿到 id，再 resume(id)
//
// 本文件不自动执行，避免误交还。需要执行时，复制其中一段到新的 .mjs 里跑。

const t = await listTaskSpaces();
console.log("现有 task spaces:", t.map((s) => `${s.id}:${s.name}(${s.ownership})`).join(" | "));