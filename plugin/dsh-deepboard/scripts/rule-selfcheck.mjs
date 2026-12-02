// 正则规则直测：对 fixture 内容逐条验证命中/漏报
import fs from 'node:fs'
import path from 'node:path'
const rules = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'scripts/sensitive-rules.json'), 'utf8'))
const line1 = 'const key = "sk-abcdefghijklmnop123456"'
const line2 = 'process.env.ARK_API_KEY = "abcdef123456"'
const line3 = 'const s = "SESSDATA=abc123"'
const line4 = '参考路径：D:\\DeskTop\\WorkSpace\\demo'
const line5 = '联系 13800138000 或 a@b.com'
for (const [tag, line] of [['sk', line1], ['ark', line2], ['sess', line3], ['path', line4], ['phone', line5]]) {
  const hits = []
  for (const rule of [...rules.hard, ...rules.suspicious]) {
    const re = new RegExp(rule.pattern, 'g')
    if (re.test(line) === true) hits.push(rule.id)
  }
  console.log(tag, '->', hits.join(',') || 'MISS')
}
// .env 文件名规则
const hf = rules.hardFilePatterns.map(r => ({ id: r.id, hit: new RegExp(r.pattern).test('.env') }))
console.log('.env filename ->', JSON.stringify(hf))
