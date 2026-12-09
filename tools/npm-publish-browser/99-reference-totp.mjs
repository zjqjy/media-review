// 参考｜TOTP 计算器（此路在 npm 上不通，留作原理备查）
//
// ⚠ 结论先说：npm 新版 2FA 只支持安全密钥 / Passkey（WebAuthn），**没有 TOTP 兜底**。
//   实测把 5 组 64 位十六进制当作 TOTP 密钥逐一试算，发布全部被拒（EOTP）。
//   那些十六进制串不是 TOTP 密钥，别在这个方向浪费时间。
//   先跑 06-list-2fa-methods.mjs 看服务端实际注册了什么，再决定走哪条路。
//
// 保留价值：
//   - 真要算 TOTP（其他服务、或验证算法理解）时能直接用
//   - 记录了"SHA1/6位/30秒"这些参数，以及 base32 编码方式（authenticator App 要的是 base32，不是 hex）
//
// 用法：node 99-reference-totp.mjs
//   输出：每 30 秒一个 6 位码

import crypto from "node:crypto";

// —— 基础：hex → base32（大多数验证器 App 接受 base32 密钥）——
function base32Encode(buf) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

// —— 标准 TOTP：HMAC-SHA1，30 秒步长，6 位 ——
function totp(secretBuf, step = Math.floor(Date.now() / 1000 / 30), { algo = "sha1", digits = 6 } = {}) {
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(step, 4);
  const h = crypto.createHmac(algo, secretBuf).update(counter).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(code % 10 ** digits).padStart(digits, "0");
}

// —— 示例：把一个 hex 串当密钥，输出 base32 + 三个窗口的码 ——
const HEX = "0000000000000000000000000000000000000000000000000000000000000000"; // ← 换成你的 32 字节 hex
const secret = Buffer.from(HEX, "hex");
const now = Math.floor(Date.now() / 1000 / 30);

console.log("base32 密钥:", base32Encode(secret));
console.log("prev/current/next:", [-1, 0, 1].map((d) => totp(secret, now + d)).join(" "));
console.log("剩余秒数:", 30 - (Math.floor(Date.now() / 1000) % 30));
console.log("\n（再次提醒：npm 发布不认这条路，见文件顶部）");