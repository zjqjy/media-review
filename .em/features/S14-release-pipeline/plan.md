# plan — S14 插件发布管线（服务器私域 + 审核门禁）

> /em new 中档：R0 澄清（4 问）+ R1 方案对比 + R2 拆分全程对话确认，本文为 R3 统一落盘产物。
> 目标：dsh-studio 插件的私有发布管线——自有服务器（npm.embedai.top + Verdaccio）私域分发 + 发布命令内置敏感信息审核门禁。

## 方案

### 需求理解（R0 Q→A）

| 追问 | 答案 | 对设计的影响 |
|------|------|-------------|
| R0-1 私域访问控制 | **A. 半开放**——源匿名可读可装，私域=「源 URL 只私下发给进圈的人」，不公开传播 | Verdaccio 不开安装鉴权、不发 token、加人零成本；不做用户体系/注册页/统计 |
| R0-2 审核落地 | **A. 硬门禁+可疑复核**——一条发布命令：硬命中（API key/token/cookie/密钥格式）直接拒发；可疑项（本机路径/联系方式/内网地址）列清单逐条确认才放行 | 发布必须是包装命令（不能裸 npm publish），扫描报告人工在环 |
| R0-3/4 服务器接入 | **A. 已备案域名 https**——`npm.embedai.top` 子域 + Caddy 反代 443；Docker 部署 | compose 双容器；Caddy 自动签 Let's Encrypt；443 已放行不用动安全组 |

背景/现状：插件 0.2.0 已发布就绪（engines.dsh/files/tarball dry-run 验证过，commit e0470f9）；服务器阿里云轻量 2核2G 北京，Docker 现成（RustDesk 同款部署惯例，镜像走 DaoCloud 源），frps/RustDesk 同机常驻（Verdaccio ~100-200MB 内存无压力）；SSH 免密直达；vault 卡《服务器密钥与配置速查》为部署事实源（注意：该卡含 token/手机号等敏感信息——本步骤的审核规则防的正是这类东西进包）。

边界（不做）：用户体系/注册页/安装统计；公共 npm 上架；插件功能改动；服务器既有服务（frp/RustDesk）不动。

验证方式（R0 摘要确认）：① 本机夹带假 key → 门禁拒发；干净包 → 发布成功；② 好友机器添加插件对话框「自定义地址 https://npm.embedai.top/」装包成功、工作台可用；③ `https://npm.embedai.top/` 可访问。

### 候选方案（R1 对比）

- **A. Node 发布命令 + Docker Compose（Verdaccio+Caddy）** ✅ 选定——一条命令闭环（pack→扫描→确认→publish→安装指引），与插件同栈零新语言；Caddy 自动 HTTPS 零证书运维；compose 进仓库可复刻。缺点：Caddy 新常驻（~40MB）。
- B. 服务器单容器 + 手动 npm publish + 独立扫描脚本——违反 R0-2 拍板（手动发布忘跑扫描=门禁虚设），证书/nginx 运维反而重。弃。
- C. GitHub Actions CI 发布——依赖插件先拆公开仓 + 服务器暴露 webhook + 密钥进 GitHub secrets（新敏感面）；好友分发场景杀鸡用牛刀。弃。

### 关键技术点

1. **发布命令** `plugin/dsh-studio/scripts/release.mjs`（Node ≥22，零第三方依赖）：`node scripts/release.mjs [版本]` → ①`npm pack` 组包 → ②解 tarball 全文扫描（规则表数据驱动 `sensitive-rules.json`）→ ③硬命中：红字报告+拒发退出 1；可疑项：编号清单+`--allow N`（可重复）逐条确认 → ④干净/放行后 `npm publish --registry https://npm.embedai.top/` → ⑤打印好友安装指引。
2. **敏感规则表** `sensitive-rules.json`（数据驱动，可累积）：
   - 硬规则（拒发）：常见 key/token 格式（`sk-`、AKIA、`ghp_`、`xox` 系）、`ARK_API_KEY=`、bilibili cookie 字段（sessdata/bili_jct/dedeuserid）、私钥块（BEGIN.*PRIVATE KEY）、vault 卡里出现过的 frp token 模式
   - 可疑规则（逐条确认放行）：本机路径（`C:\Users\<名>`、`D:\DeskTop`）、邮箱、手机号（1[3-9]\d{9}）、QQ/微信号模式、内网 IP（192.168/10./172.16-31/100.64-127 Tailscale 段）、真实姓名+联系方式组合、embedai.top 之外的服务器域名/IP
3. **服务器部署件** `plugin/dsh-studio/deploy/`：`docker-compose.yml`（verdaccio 官方镜像 + caddy 镜像；数据卷持久化；镜像走 DaoCloud 源 `docker.m.daocloud.io`——服务器既有惯例）+ `Caddyfile`（npm.embedai.top → verdaccio:4873，自动 HTTPS）+ Verdaccio config（`$authenticated` 只挂 publish，安装匿名）
4. **安装源会话级**：添加插件对话框的「自定义地址」是每次安装时选的（非持久设置）→ 好友文档必须写明每次添加插件都要选一次源

## 拆分

| ID | 名称 | 内容 | 依赖 | 验证方式 | 预估 |
|----|------|------|------|----------|------|
| S14-A | 发布命令（审核门禁） | release.mjs + sensitive-rules.json + node --test 单测（假 key 拒发/干净放行/规则命中表） | 无 | 夹带假 key→拒发；干净→发布成功；单测绿 | ~1.5h |
| S14-B | 服务器部署件 | deploy/（compose + Caddyfile + verdaccio config + 部署 SOP） | 无（可与 A 并行） | 服务器 `docker compose up -d` → `https://npm.embedai.top/` 返回 Verdaccio 页 | ~1h |
| S14-C | 真实发布 + 端到端 | release.mjs 真发 0.2.0 → 自有 DSH 用「自定义地址」实装验证（注意与开发 junction 版共存/卸载顺序） | A+B | 添加插件对话框自定义地址装包成功，画布可用 | ~0.5h |
| S14-D | 好友接入指引 | docs/好友接入.md 定稿（URL+三步装+更新说明+安装源会话级提醒）；vault 沉淀方法论卡 | A+B+C | 文档 review；好友实装反馈 | ~0.5h |

### 关键决策

- 发布命令用 Node（与插件同栈，engine 已要求 node≥22.19，零新语言）
- Verdaccio 走 Docker + DaoCloud 镜像源（服务器既有惯例）
- Caddy 自动 HTTPS（不引 nginx/不用阿里云免费证书手动续期）
- 私域半开放（匿名读），鉴权只挂在 publish 侧（`$authenticated`）
