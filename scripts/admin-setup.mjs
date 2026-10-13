// Prints ADMIN_PASSWORD_HASH and ADMIN_TOTP_SECRET for .env.local.
// Run on the server: npm run admin:setup
// The format must match verifyPassword() in lib/admin-auth.ts.
import { randomBytes, scryptSync } from "node:crypto";
import { createInterface } from "node:readline";

function ask(question) {
  return new Promise((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    // Hide typed characters.
    rl._writeToOutput = (text) => {
      if (text.includes(question)) process.stdout.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const password = await ask("设置后台密码（至少 12 位，不显示）：");
if (password.length < 12) {
  console.error("密码至少 12 位");
  process.exit(1);
}
if ((await ask("再输入一次：")) !== password) {
  console.error("两次输入不一致");
  process.exit(1);
}
const [N, r, p] = [32768, 8, 1];
const salt = randomBytes(16);
const hash = scryptSync(password, salt, 32, { N, r, p, maxmem: 64 << 20 });
const encoded = `scrypt:${N}:${r}:${p}:${salt.toString("base64url")}:${hash.toString("base64url")}`;

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let bits = "";
for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, "0");
let secret = "";
for (let i = 0; i < bits.length; i += 5)
  secret += alphabet[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];

console.log(`
把下面两行加入服务器的 .env.local，然后重启服务：

ADMIN_PASSWORD_HASH=${encoded}
ADMIN_TOTP_SECRET=${secret}

在手机验证器（微信小程序「腾讯身份验证器」、Google Authenticator、1Password 等）
里手动添加账号，密钥填上面的 ADMIN_TOTP_SECRET，类型选「基于时间」。
也可以用这个链接生成二维码：
otpauth://totp/${encodeURIComponent("听见后台")}?secret=${secret}&issuer=${encodeURIComponent("听见")}

这两行等同于后台钥匙，不要发到聊天或提交到仓库。`);
