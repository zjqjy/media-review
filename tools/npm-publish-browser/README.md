# npm 发布用的浏览器脚本集

跑 `npm publish` 之前/之后，需要点 npm 网站的**那几件事**，都写成了可直接运行的脚本。

> 这不是给"人照着点"的说明书，而是**可执行脚本**：每个文件都是一轮完整的 ego-browser 操作，
> 复制过去改两行常量（用户名/包名）就能用。代码全在 `.mjs` 里，不在 md 里。

---

## 怎么跑

PowerShell 里（路径换成你的实际路径）：

```powershell
ego-browser nodejs -e "await import('file:///D:/DeskTop/WorkSpace/Code/media-review/tools/npm-publish-browser/02-create-granular-token.mjs')"
```

三条硬规矩：

1. **必须写成 `.mjs` 文件再 `-e import`**。PowerShell 没有 heredoc，直接 `-e` 传多行/带引号的脚本会被拆坏。
2. **要 Full Access 运行**。ego-browser 要连本机 `ego_cli bootstrap`，沙箱里会报 `Failed to connect to ego_cli bootstrap`。
3. **每个文件是一"轮"**。ego-browser 每次调用都是新进程，变量不跨轮；需要连着的动作写在同一个文件里。

---

## 脚本清单（按发布流程顺序）

| # | 文件 | 干什么 | 何时跑 | 预期输出 |
|---|---|---|---|---|
| 1 | `01-check-login-state.mjs` | 探测浏览器里 npm 是否已登录 | 注册完账号后 | `loggedIn: true` |
| 2 | `02-create-granular-token.mjs` | 建 granular token：勾 bypass 2FA、读写、全部包、7 天 → 生成 → 抓 token | **账号 2FA 已开之后** | `{ token: "npm_...", length: 40 }` |
| 3 | `03-verify-token-bypass.mjs` | 复核 token 的 bypass 复选框是不是真的勾上了 | 建完 token 立刻 | `{ bypass: true }` |
| 4 | `04-enable-2fa-security-key.mjs` | 把 2FA 向导开到「填密钥名」那步，然后交还给人 | 首次开 2FA | 交还控制权（最后一下必须真人点） |
| 5 | `05-set-write-2fa-preference.mjs` | 打开「写操作强制 2FA」偏好 | 2FA 启用后 | `requirementChecked: true` + saved |
| 6 | `06-list-2fa-methods.mjs` | 列出服务端实际注册的 2FA 方式（"真的开了吗"的判据） | 开完 2FA / 排错时 | 密钥名 + 创建时间 |
| 7 | `07-check-staged-packages.mjs` | 看暂存队列是否为空 | publish 返回 202 / 409 之后 | "no package versions waiting" |
| 8 | `08-check-package-version-page.mjs` | 在包版本页确认版本真的上线了 | publish 之后 **（权威判据）** | 版本行 + `latest` 标签 |
| 9 | `09-handoff-resume.mjs` | 交还控制权 / 接管回来的模板 | 任何要真人介入的环节 | 列出 task spaces |
| 10 | `10-probe-element.mjs` | 元素探针：快照 / 视口命中 / 事件序列 | 选择器失效、点了没反应时 | `hitSelf`、`__evLog` |
| 99 | `99-reference-totp.mjs` | TOTP 计算（**npm 发布不认这条路**，留作原理备查） | 基本用不上 | 6 位码 + base32 |

---

## 两个顺序不能错的地方

### ① 先开 2FA，再建 bypass token

账号没开 2FA 时，token 的 bypass 开关**会被服务端静默改回**。现象是"点一下立刻弹回"，很容易误判成前端问题。

```
04（开 2FA，需真人点最后一下）
  ↓
06（自查：能列出安全密钥才算开成）
  ↓
02（建 token，勾 bypass）
  ↓
03（复核 bypass 真的勾上了）
```

### ② 发布后用 08 验，别用 API

`npm publish` 打印 `+ pkg@ver` 只说明请求被接受；实测 registry API / `npm view` / tarball 可能还返回 404 或旧值，而网页版本页已经能看到了。顺序：**网页先可见 → 几分钟后 API 一致**。

---

## 关键坑（脚本里已内置规避，改脚本时别改掉）

| 坑 | 规避方式（在哪） |
|---|---|
| 元素在视口外 → 点击"成功"但点在空处 | 先 `scrollIntoView` 再取 `getBoundingClientRect()` 用 `mouse.click(x,y)`（`02`、`05` 里的 `clickInView`） |
| ref（`@34`）跨轮失效 | 跨轮一律用 `loc=` / `text=` 定位，`@NN` 只在同一轮内用 |
| bypass 勾了又弹回 | `02` 里勾完立刻读回 `checked`，false 就直接抛错中止，不白建 |
| 勾选后点保存被表单重置 | `05` 里做了二次尝试 |
| WebAuthn 在自动化会话里抛 NotAllowedError | `04` 走到最后一步就 `handOff()`，交给人 |
| handOff 后自己去抢控制权 | 会硬报错 "Control ... is with the user"；`09` 里写明先 `listTaskSpaces()` 拿 id 再 `takeOverTaskSpace(id)` |

---

## 安全

- 脚本里**不含 token/密码**：token 由 `02` 运行时抓取，需你手动写入 `~/.npmrc`：
  ```
  //registry.npmjs.org/:_authToken=npm_xxxxx
  ```
  一行一条，别和别的配置拼行（拼行会导致读不到 auth，报 ENEEDAUTH）。
- `_raw/` 子目录是当初实录的 70+ 轮调试脚本（未整理），已 gitignore，仅本机留档。

---

## 相关

完整流程、发布协议原理、12 个坑的复盘见知识库：
`30_方法论/DSH插件发布npm官方源全流程（占名+2FA+浏览器自动化+镜像同步）.md`