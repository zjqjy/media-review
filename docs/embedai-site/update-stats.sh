#!/bin/bash
# embedai.top 站点聚合数据快照（EM-SKILL S5-A）
# 每 10 分钟由 /etc/cron.d/embedai-stats 触发；直查 Umami 的 postgres 库写静态 stats.json
# （不用 Umami REST：本版 metrics 接口 400 无法用，SQL 直查版本无关；stats 数字已与 REST 交叉验证一致）
# 数据消费方：S5 猫播报(cat-widget.js) 与 S6 /stats 看板页；nginx location = /api/stats.json 同域直出
# 排查：tail /var/log/embedai-stats.log
# S14 追加：dsh-studio 插件下载统计（数据源=verdaccio 日志的 tarball/packument GET）
set -u
OUT="/var/www/embedai-stats/stats.json"
LOG="/var/log/embedai-stats.log"
VLOG="/opt/verdaccio/data/verdaccio.log"
LAUNCH="2026-11-14"   # 上线日：运行天数与全期统计起点
W=$(grep -E '^website_id=' /opt/umami/ADMIN_PASS | head -1 | cut -d= -f2-)
DBP() { docker exec umami-db-1 psql -U umami -d umami -tAc "$1"; }

T0=$(date -d "today 00:00" -Iseconds)
W0=$(date -d "7 days ago" -Iseconds)
L0=$(date -d "$LAUNCH" -Iseconds)
DAYS=$(( ( $(date +%s) - $(date -d "$LAUNCH" +%s) ) / 86400 ))
WHER="website_id='$W' AND event_type=1"

today_pv=$(DBP "SELECT count(*) FROM website_event WHERE $WHER AND created_at >= '$T0'")
today_uv=$(DBP "SELECT count(DISTINCT session_id) FROM website_event WHERE $WHER AND created_at >= '$T0'")
total_pv=$(DBP "SELECT count(*) FROM website_event WHERE $WHER AND created_at >= '$L0'")
total_uv=$(DBP "SELECT count(DISTINCT session_id) FROM website_event WHERE $WHER AND created_at >= '$L0'")
top_all=$(DBP  "SELECT COALESCE(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT url_path AS path, count(*)::int AS count FROM website_event WHERE $WHER AND created_at >= '$L0' GROUP BY url_path ORDER BY count(*) DESC LIMIT 5) t")
top_week=$(DBP "SELECT COALESCE(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT url_path AS path, count(*)::int AS count FROM website_event WHERE $WHER AND created_at >= '$W0' GROUP BY url_path ORDER BY count(*) DESC LIMIT 5) t")

# ── S14 插件下载统计：verdaccio 日志里的 tarball GET=真实安装，packument GET=被查看 ──
plugin_installs=0; plugin_installs_today=0; plugin_views=0
if [ -r "$VLOG" ]; then
  plugin_installs=$(grep -cE 'GET /dsh-studio/-/dsh-studio-[0-9.]+' "$VLOG" || true)
  plugin_views=$(grep -cE 'GET /dsh-studio($|\?)' "$VLOG" || true)
  TODAY=$(date +%Y-%m-%d)
  plugin_installs_today=$(grep -E "$(date '+%d/%b/%Y')" "$VLOG" | grep -cE 'GET /dsh-studio/-/dsh-studio-[0-9.]+' || true)
fi

JSON=$(jq -n \
  --argjson a "$today_pv" --argjson b "$today_uv" \
  --argjson c "$total_pv" --argjson d "$total_uv" \
  --argjson e "$top_all"  --argjson f "$top_week" \
  --argjson inst "$plugin_installs" --argjson instT "$plugin_installs_today" --argjson views "$plugin_views" \
  --arg ts "$(date -Iseconds)" --argjson days "$DAYS" \
  '{today:{pv:$a,uv:$b}, total:{pv:$c,uv:$d},
    topAll:$e, topWeek:$f, runtimeDays:$days, updatedAt:$ts,
    plugin:{installs:$inst, installsToday:$instT, packumentViews:$views}}')

if [ -z "$JSON" ] || [ "$(printf '%s' "$JSON" | jq '.today.pv')" = "null" ]; then
  echo "$(date '+%F %T') ERROR query failed, keep previous" >> "$LOG"; exit 1
fi
mkdir -p "$(dirname "$OUT")"
printf '%s\n' "$JSON" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT"
echo "$(date '+%F %T') OK today_pv=$today_pv today_uv=$today_uv total_pv=$total_pv plugin_installs=$plugin_installs" >> "$LOG"
