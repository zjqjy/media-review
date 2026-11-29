# plan — S15 画布粘贴 + 更新推送浮条

> /em new 中档：R0 三问澄清 + R1 方案对比 + R2 拆分全程对话确认，本文为 R3 统一落盘产物。
> 目标：① 画布直接粘贴（图片/文件→素材卡、文字→便签卡）② 更新推送浮条（自检私有源 latest，引导面板更新）。

## 方案

### 需求理解（R0 Q→A）

| 追问 | 答案 | 对设计的影响 |
|------|------|-------------|
| R0-1 素材落位 | **A. `01_素材/剪贴板/`**（时间戳命名防重） | 与「外部导入」同族惯例；事后可右键「整理到…」归类；素材回收 Rxx 关联不受影响 |
| R0-2 文字粘贴 | **A. 便签卡（sticky）** | 快记语义；右键可「转为 AI 指令/本路要求」 |
| R0-3 更新推送 | **A. 画布浮条 + 引导插件面板** | 安全边界：插件代码不能静默改自己；更新动作由用户在面板确认 |

背景/现状：素材导入链路已有（pick/import-asset 落 `01_素材/外部导入/`，骨架直接复用）；registry 匿名可读（自检 fetch 无鉴权）；host/client 同包同版本（`/studio/api/info` 返回版本）。

边界（不做）：剪贴板历史/多物件混合粘贴拆分；自动静默更新；粘贴文件类型转换。

验证方式（R0 摘要确认）：① 截图→画布 Ctrl+V→素材卡 + `01_素材/剪贴板/` 落盘；② 复制文字→Ctrl+V→便签卡；③ 发更高版本→进画布浮条出现版本号。

### 候选方案（R1 对比）

- **A. client 粘贴监听 + host 上传端点；自检 fetch registry** ✅ 选定——链路无新依赖、复用素材登记骨架、自检零后端改动。风险：大文件上传慢（20MB 上限缓解）、iframe 剪贴板权限（Desktop 同源无碍）。
- B. host 轮询系统剪贴板——后台常驻+隐私观感差+跨平台差异大。弃。
- C. host 定时任务+会话通知——通知通道与会话粒度错位、常驻开销。弃。

### 关键技术点

1. **host `POST /studio/api/upload`**：raw body（binary）+ `x-filename` 头；落 `01_素材/剪贴板/<时间戳>_<安全化文件名>` 防重（复用 import-asset 骨架）；登记素材卡（kind 按扩展名硬推断）；20MB 上限（超限 413）。
2. **client paste 监听**：画布视图激活时 document 捕获 `paste`；输入框（INPUT/TEXTAREA/isContentEditable）聚焦不拦截；`clipboardData.items` 分流——`kind==='file'`（图片/文件）→ File→ArrayBuffer→fetch upload→素材卡落位（视口中心附近）；纯文本（无 file item）→ 便签卡（视口中心）。
3. **更新自检 `update-check.js`**：`REGISTRY_URL = 'https://npm.embedai.top/'` 常量；fetch `{REGISTRY_URL}dsh-studio` → `dist-tags.latest` vs `/studio/api/info` version（semver 比较，相等/本地更高=不提示）；1h 缓存（内存 + localStorage 时间戳）；浮条组件（版本号+「去更新」按钮+关闭钮，关=本次会话不再提示）。
4. **安全边界**：浮条只引导（「插件面板 → dsh-studio → 更新」），插件代码不静默改 profile。

## 拆分

| ID | 名称 | 内容 | 依赖 | 验证方式 | 预估 |
|----|------|------|------|----------|------|
| S15-A | 剪贴板粘贴链路 | host upload 端点 + client paste 分流 + 单测（upload 落盘/防重/kind 推断；大小上限 413） | 无 | 截图→Ctrl+V→素材卡；文字→便签卡；落盘核验 | ~2h |
| S15-B | 更新自检浮条 | update-check.js + 浮条组件 + CSS + 单测（latest 对比逻辑） | 无（可并行） | mock 高版本浮条出现；当前版本不出现 | ~1h |
| S15-C | 真机验证 + 发版 | 0.3.0 走 release.mjs（门禁）→ 插件面板更新 → 三项粘贴实测 | A+B | 面板显示更新可用并更新成功；粘贴三项实测；浮条消失 | ~0.5h |

### 关键决策

- 上传用 **raw body + x-filename 头**（不用 multipart——host 纯标准库风格，省解析依赖）
- 大小上限 **20MB**（413 Payload Too Large 提示）
- registry URL **写死常量**（私域源地址即私域约定；换源只改一处）
- 版本对比源：`/studio/api/info`（host/client 同包同版）
- 浮条可手动关（本次会话不再提示），不静默改插件
