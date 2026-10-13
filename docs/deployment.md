# 生产部署与交接

> 任何改动生产服务器、域名、配置或数据的操作，完成后都要更新本文件，并在文末「变更记录」追加一条。
> 生产操作必须先得到运营者同意。不要在本文件、聊天或提交里写入任何密码、密钥、令牌。

最后核对：2026-10-13。

## 当前生产环境（2026-10-13 起）

```
小程序 / 浏览器
  → https://tingjian.rainflowtb.cn        （DNS 解析到腾讯云 EdgeOne）
  → EdgeOne 回源 https://ipv4.instser.cn:11311
  → 新服务器 192.168.1.9 的 nginx 站点 `tingjian`（监听 11311，自签名源站证书）
  → 应用 127.0.0.1:3100（systemd 服务 `tingjian`）
```

| 项目     | 值                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------- |
| 机器     | NanoPi-R3S，Ubuntu 24.04，arm64，2 GB 内存                                                           |
| 内网地址 | `192.168.1.9`（在运营者的 Mac 所在内网）                                                             |
| 公网地址 | `ipv4.instser.cn`（EdgeOne 的回源地址，端口 11311）                                                  |
| 运行方式 | systemd `tingjian`，`User=tingjian`，`MemoryMax=900M`，只监听 `127.0.0.1:3100`                       |
| Node.js  | 系统自带 v22（`node:sqlite` 会打印 ExperimentalWarning，属正常）                                     |
| 对外路径 | 只开放 `/api/mini/`、`/admin`、`/api/admin/`、`/_next/static/`；其余 404，网页版和它的口令接口不对外 |

**旧服务器 `2.26.200.160` 已不承接流量。** 它上面的 Docker 容器 `tingjian-web-1` 仍在运行（未停用，可作回退参考），但域名已不指向它，**不要再往那台机器部署或改配置**。`.local/deployment-audit.json` 是 2026-10-03 的历史记录，已过时。

### 同一台机器上的其他服务

这台机器还跑着 nginx 站点 ddns-go、localapi、new-api、scloud，以及 MySQL、frps、docker、danted 等。只动 `tingjian` 相关的文件；改 nginx 前必须 `nginx -t`。nginx 是 1.24，不支持单独的 `http2 on;` 指令。

## 怎么连上

- 从运营者的 Mac（内网）：`ssh -i ~/.ssh/id_ed25519_tingjian root@192.168.1.9`
- 从外网：主机名用 `ipv4.instser.cn`（同一台机器）。
- 旧服务器（只读排查用）：在 Mac 上 `ssh -i ~/.ssh/id_ed25519_tingjian root@2.26.200.160`
- 两台都已装好 Mac 上的专用密钥 `id_ed25519_tingjian`，请用密钥登录，不要使用或记录密码。

## 目录

| 路径                                    | 内容                                                              |
| --------------------------------------- | ----------------------------------------------------------------- |
| `/opt/tingjian/app`                     | 当前运行的代码（含 `.next` 构建产物和 Linux 版 `node_modules`）   |
| `/opt/tingjian/app.prev`                | 上一个版本，用于快速回退                                          |
| `/opt/tingjian/runtime.env`             | 生产环境变量（`640 root:tingjian`），systemd 的 `EnvironmentFile` |
| `/opt/tingjian/data/miniprogram.sqlite` | 用户与学习记录数据库（`600 tingjian`）                            |
| `/opt/tingjian/data/ai-settings.json`   | 后台/网页里保存的 AI 配置，会覆盖 `runtime.env` 里的同名项        |
| `/opt/tingjian/edge`                    | edge-tts 的 Python 虚拟环境（Edge 目前不可用，见下）              |
| `/opt/tingjian/backups`                 | 数据库备份                                                        |
| `/etc/nginx/sites-available/tingjian`   | nginx 站点（11311）                                               |
| `/etc/nginx/tingjian/origin.{crt,key}`  | 源站自签名证书（10 年）                                           |
| `/etc/systemd/system/tingjian.service`  | 服务定义                                                          |

`runtime.env` 里有这些项（只列名字）：模型与识别（`LLM_*`、`VISION_*`、`TENCENT_*`、`ASR_PROVIDER`、`HANDWRITING_PROVIDER`、`TTS_*`、`EDGE_TTS_PYTHON`、`FFMPEG_PATH`），小程序（`WECHAT_APP_ID`、`WECHAT_APP_SECRET`、`MINI_API_BASE_URL`、`MINI_OPERATOR`、`MINI_CONTACT`、`MINI_AI_PROCESSORS`、`MINI_PRIVACY_VERSION`、`MINI_TRUST_PROXY=1`、`MINI_DATABASE_FILE`、`AI_SETTINGS_FILE`），网页口令 `APP_ACCESS_TOKEN`，后台 `ADMIN_PASSWORD_HASH`、`ADMIN_TOTP_SECRET`。改完执行 `systemctl restart tingjian`。

## 常用操作

```bash
systemctl status tingjian            # 状态
journalctl -u tingjian -n 50         # 日志
systemctl restart tingjian           # 重启（停止时退出码 143 视为正常）
nginx -t && systemctl reload nginx   # 改 nginx 后
curl -s http://127.0.0.1:3100/api/mini/config            # 本机自检
curl -s https://tingjian.rainflowtb.cn/api/mini/config   # 公网自检（经 EdgeOne）
```

### 发布新版本服务端

服务器内存小，**不要在服务器上 `next build`**。在 Mac 上构建后整包上传：

1. Mac 项目目录：`npm run typecheck && npm test && npx next build`
2. 打包（排除 `node_modules`、`.git`、`.local`、`miniprogram`、`.env*`、`.next/cache`、`docs`、`services/*/.venv`、`__pycache__`；用 `COPYFILE_DISABLE=1 tar --no-mac-metadata --no-xattrs`），传到服务器 `/opt/tingjian/app.tgz`。
3. 服务器：解压到 `/opt/tingjian/app.new` → `chown -R root:root` → 在其中 `npm ci --omit=dev` → `mkdir -p .next/cache && chown tingjian:tingjian .next/cache`。
4. 切换：`systemctl stop tingjian; rm -rf app.prev; mv app app.prev; mv app.new app; systemctl start tingjian`，然后本机和公网自检。
5. 回退：`systemctl stop tingjian; mv app app.bad; mv app.prev app; systemctl start tingjian`。

### 数据库备份

```bash
sqlite3 /opt/tingjian/data/miniprogram.sqlite ".backup /opt/tingjian/backups/manual-$(date +%Y%m%d%H%M).sqlite"
```

在线备份即可，不用停服务。备份含用户数据，只放在 `/opt/tingjian/backups`（700），不要拷出服务器。

## 运营后台

- 地址：https://tingjian.rainflowtb.cn/admin，密码 + 两步验证码登录。
- 登录信息只保存在运营者 Mac 桌面的「听见后台登录」文件夹里（权限 600），不在任何文档或仓库中。
- 忘记密码或要换：在服务器 `cd /opt/tingjian/app && npm run admin:setup`，把输出两行替换进 `runtime.env` 的 `ADMIN_PASSWORD_HASH`、`ADMIN_TOTP_SECRET`，再重启服务。
- 后台改的模型配置、AI 提供商、朗读服务、额度与开关都是**保存即生效**，小程序下一次请求就用新配置，不需要发版。

## 当前服务状态（2026-10-13）

- 大模型：DeepSeek（运营者已充值）。配置文件里另有一套商汤日日新可用，可在后台「AI 提供商」保存后切换。
- 朗读：服务器端为**腾讯云语音合成**（`TTS_BACKEND=tencent`，腾讯云「语音合成-通用」免费资源包 800 万字符，有效期至 2027-01-13）。Edge 在线语音自 2026-10 起被微软拒绝（403，edge-tts issue #490），暂不可用。
- 小程序 1.2.0 起优先用微信同声传译插件 `WechatSI`（provider `wx069ba97219f66d99`，版本 0.3.10）朗读 50 字以内的内容，失败或超额时回落到服务器腾讯云。后台「额度与开关」可关闭插件。
- 识别：腾讯云 OCR、一句话识别、手写识别。
- 数据：2026-10-13 从旧服务器迁入（2 个用户、10 份记录），迁移前的新库空库备份在 `/opt/tingjian/backups/`。

## 小程序发布

- AppID `wx3e5a47b0e400ec11`。正式包：`npm run mini:release`（读取本机 `.env.local` 的公开信息，强制 HTTPS 正式域名）。
- 上传：`/Applications/wechatwebdevtools.app/Contents/MacOS/cli upload --project <项目路径> -v <版本> -d "<备注>"`。备注不要太长，过长会上传失败。
- 提交审核、发布由运营者在微信公众平台完成。1.2.0 的进度见 `docs/miniprogram-release-1.2.0.md`。

## 待办与已知问题

- **隐私公开信息未同步**：微信平台隐私指引已于 2026-10-13 更新，但服务器 `runtime.env` 仍是 `MINI_PRIVACY_VERSION=2026-10-04`、`MINI_AI_PROCESSORS=腾讯云、DeepSeek、Microsoft Edge 在线语音`。需运营者确认后改为平台上生效的值并重启服务（见 `docs/miniprogram-release-1.2.0.md`）。注意：登录接口要求客户端隐私版本与服务器一致，改版本号前确认新版小程序读取的是服务器下发的版本。
- 按 IP 限流读取 EdgeOne 传入的 `EO-Client-IP`。有人绕过 EdgeOne 直连 `ipv4.instser.cn:11311` 可以伪造这个值。建议在 EdgeOne 开启回源鉴权，或让 11311 只放行 EdgeOne 回源 IP。
- 旧服务器 `2.26.200.160` 是否停用，由运营者决定。

## 变更记录

- 2026-10-13：生产迁移到 192.168.1.9（EdgeOne → :11311 → nginx → systemd `tingjian`）；导入旧服务器数据库；启用运营后台；朗读切到腾讯云；DeepSeek 恢复；小程序 1.2.0（含 WechatSI 0.3.10）上传为开发版本。
