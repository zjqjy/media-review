# S14-B 部署 SOP：npm.embedai.top（Verdaccio 私域源）

> 服务器：阿里云轻量 2核2G 北京（`123.56.242.178`，Tailscale `100.93.26.20`）。
> 已有常驻：nginx（80/443，vhost 在 /etc/nginx/conf.d/）、acme.sh（证书，cron 续期）、frps、RustDesk、umami（127.0.0.1:3001）。
> 本设计**复用宿主 nginx + acme.sh**（不引 Caddy——80/443 已被 nginx 占用），Verdaccio 容器只听 `127.0.0.1:4873`。

## 前置（一次性，用户操作）

1. **DNS**：阿里云 DNS 控制台给 `embedai.top` 加 A 记录 `npm → 123.56.242.178`（TTL 10 分钟）。
   服务器上有 aliyun CLI（/usr/local/bin/aliyun）但未配凭据；配好凭据后也可自助：
   `aliyun dns AddDomainRecord --DomainName embedai.top --RR npm --Type A --Value 123.56.242.178`
2. 验证解析：`Resolve-DnsName npm.embedai.top`（本机）或 `dig +short npm.embedai.top`（服务器）→ `123.56.242.178`

## 部署（SSH 到服务器执行）

```bash
# 1. 目录与文件（本机 scp 上传 deploy/ 三件：docker-compose.yml / verdaccio.yaml / nginx-npm.conf）
mkdir -p /opt/verdaccio/data && cd /opt/verdaccio
# scp root@本机… （在本机执行：scp deploy/* root@123.56.242.178:/opt/verdaccio/）
chown -R 10001:10001 data        # verdaccio 容器内运行用户

# 2. 起容器
docker compose up -d
docker logs verdaccio --tail 5   # 应无 fatal
curl -s http://127.0.0.1:4873/ | head -3   # 应返回 HTML

# 3. 证书（acme.sh http 验证——依赖 DNS 已生效；⚠ 本机 webroot 惯例是 /var/www/acme，不是 /var/www/html）
acme.sh --issue -d npm.embedai.top -w /var/www/acme --server letsencrypt
mkdir -p /etc/nginx/ssl
acme.sh --install-cert -d npm.embedai.top \
  --fullchain-file /etc/nginx/ssl/npm.embedai.top.fullchain.cer \
  --key-file /etc/nginx/ssl/npm.embedai.top.key \
  --reloadcmd "systemctl reload nginx"
# 顺序注意：先装 http-only 验证 vhost（80）再签——完整 vhost 的 443 块没证书时 nginx -t 直接失败。
# 本机已激活（2026-11-29），此节仅作重装/迁移参考。

# 4. nginx vhost
cp nginx-npm.conf /etc/nginx/conf.d/npm.conf
nginx -t && systemctl reload nginx
curl -s https://npm.embedai.top/ -o /dev/null -w '%{http_code}\n'   # 期望 200

# 5. 发布账号（max_users=-1 已关自助注册；账号由本步骤手动生成）
#    ⚠ 实锚教训（S14-C）：max_users=-1 时 PUT /-/user 端点对**已存在用户也拦**（registration disabled）
#    → npm login / token 路线不可用；改用 Basic 认证（_auth=base64(user:pass)），htpasswd 插件直接校验
PASS=$(openssl rand -hex 12)
printf 'zjq:%s\n' "$(openssl passwd -apr1 "$PASS")" > /opt/verdaccio/data/htpasswd
chmod 600 /opt/verdaccio/data/htpasswd
echo "$PASS" > /root/.verdaccio-publish-pass && chmod 600 /root/.verdaccio-publish-pass
# 本机 .npmrc 写（不回显）：
#   printf '%s' "zjq:$PASS" | base64 -w0   →  //npm.embedai.top/:_auth=<base64>
# （密码存服务器 /root/.verdaccio-publish-pass，不进聊天记录/仓库）

# 6. 登录态：见第 5 步——Basic 认证直接写本机 ~/.npmrc，无 token 端点可用
#    （S14-C 实锚：max_users=-1 下 PUT /-/user 对已存在用户也 409；token 在 verdaccio 重启后同样失效）
```

## 验证清单

- [x] `https://npm.embedai.top/` 200（2026-11-29 激活，Let's Encrypt ECC 证书，acme.sh cron 自动续期）
- [x] `dsh-studio@0.2.0` 已入源（公网 `npm view` 元数据正常）
- [x] 重复发布 409 版本保护、发布凭据 Basic 认证（401 拦匿名写）
- [ ] 好友端：添加插件 → 自定义地址 `https://npm.embedai.top/` → 包名 `dsh-studio` → 装上（待好友实测）

## 日常运维

- 发新版：本机 `node scripts/release.mjs`（门禁+发布一条命令）
- 加好友：无需任何操作（匿名读）；要「撤权限」时在 nginx 层加 deny 或转 token 白名单（见 plan.md 边界）
- 换发布密码：重跑 SOP 第 5 步 + 重新取 token（第 6 步）
- 日志：`docker logs verdaccio`；数据卷：`/opt/verdaccio/data`（含 htpasswd 与包存储，**备份这个目录=备份整个源**）
