# 生产部署与交接

> 任何改动生产服务器、域名、配置或数据的操作，完成后都要更新本文件，并在文末「变更记录」追加一条。
> 生产操作必须先得到运营者同意。不要在本文件、聊天或提交里写入任何密码、密钥、令牌。

最后核对：2026-10-14。当前部署及未完成的微信提审事项见 `docs/miniprogram-release-1.2.1.md`。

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
| 对外路径 | 开放 `/api/mini/`、`/admin`、`/api/admin/`、`/_next/static/`；`/`返回服务健康JSON，其余404，网页版和它的口令接口不对外 |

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
- 后台配置保存即生效，但2026-10-14部署起，小程序接口会校验已披露的处理方：ASR/手写/TTS为腾讯，文本模型为官方HTTPS `api.deepseek.com`根路径或`/v1`。未披露配置会使对应功能返回503；更换处理方需先更新指引、授权版本及代码允许范围，不能只在后台切换。

## 当前服务状态（2026-10-14）

- 大模型：DeepSeek（运营者已充值），`https://api.deepseek.com/v1`。配置中另有商汤日日新，但未纳入本版小程序隐私披露和允许范围，不能直接切换给小程序使用。
- 朗读：服务器端为**腾讯云语音合成**（`TTS_BACKEND=tencent`，腾讯云「语音合成-通用」免费资源包 800 万字符，有效期至 2027-01-13）。Edge 在线语音自 2026-10 起被微软拒绝（403，edge-tts issue #490），暂不可用。
- 小程序 1.2.0 起优先用微信同声传译插件 `WechatSI`（provider `wx069ba97219f66d99`，版本 0.3.10）朗读 50 字以内的内容，失败或超额时回落到服务器腾讯云。后台「额度与开关」可关闭插件。
- 识别：腾讯云 OCR、一句话识别、手写识别。
- 数据：2026-10-13 从旧服务器迁入（2 个用户、10 份记录），迁移前的新库空库备份在 `/opt/tingjian/backups/`。
- 服务端：本次1.2.1配套修复已部署，Build ID `z2lWVrIDYPXzD1LpE1MUS`，服务active；数据库完整，账号及学习文档数量与切换前一致。
- 隐私公开信息：`MINI_PRIVACY_VERSION=2026-10-14`，`MINI_AI_PROCESSORS=腾讯云（OCR、ASR、TTS）、DeepSeek、微信同声传译插件 WechatSI；腾讯云 EdgeOne（网络加速与安全防护）`；源站与公网核验一致。**微信独立隐私指引已获通过、后台显示“已更新”；1.2.1于2026-10-14 16:58:49提交代码审核，尚未正式发布。** 旧版本授权业务请求会返回401要求重新同意，退出与注销仍可用。

## 小程序发布

- AppID `wx3e5a47b0e400ec11`。正式包：`npm run mini:release`（读取本机 `.env.local` 的公开信息，强制 HTTPS 正式域名）。
- 上传：`/Applications/wechatwebdevtools.app/Contents/MacOS/cli upload --project <项目路径> -v <版本> -d "<备注>"`。备注不要太长，过长会上传失败。
- 最终1.2.1已于2026-10-14 16:24:03上传开发者平台，包1120210字节，包含默认不勾选、自主勾选后登录/授权的整改。16:58:49后台正式提审并显示“审核中”。原14:58上传已被本次替代。最新发布交接见 `docs/miniprogram-release-1.2.1.md`；旧1.2.0记录仅作历史参考。
- 本轮原电脑操作工具已恢复访问。独立隐私指引与1.2.1关联草稿已分别更新用途、完整处理方及附件，独立指引随后获通过；旧1.2.0为审核不通过，无需撤回进行中的旧审核。正式发布仍须等待新版代码通过。

## 待办与已知问题

- 隐私修复已部署、独立指引已通过、最新1.2.1已提审；待平台审核及正式发布。备份/旧副本、第三方授权与日志配置、儿童同意/权利受理等持续运营事项见 `docs/miniprogram-release-1.2.1.md`，不能把提交审核当作这些运营措施已落实。审查依据见 `docs/privacy-audit-2026-10-14.md`。
- 本次数据库和配置回退备份分别为 `/opt/tingjian/backups/before-1.2.1-20261014T070109Z.sqlite`、`runtime-before-1.2.1-20261014T070109Z.env`，均600，只留服务器。代码回退位于app.prev；更早app.prev归档见1.2.1交接。尚未部署自动备份过期清理；恢复业务库前必须核对后续写入及注销请求。
- 按 IP 限流读取 EdgeOne 传入的 `EO-Client-IP`。有人绕过 EdgeOne 直连 `ipv4.instser.cn:11311` 可以伪造这个值。建议在 EdgeOne 开启回源鉴权，或让 11311 只放行 EdgeOne 回源 IP。
- 旧服务器 `2.26.200.160` 是否停用，由运营者决定。

## 变更记录

- 2026-10-14（下午后续）：原电脑操作工具恢复微信后台访问。更新独立隐私指引、完整处理方及附件并提交，随后后台“已更新”且运营者确认通过。读到1.2.0“默认自动同意”驳回原因后，给登录页和权限弹窗加入默认未选中的明示同意复选项及逻辑守卫；205项测试、小程序类型检查和构建通过。16:24:03上传最终1.2.1（1120210字节），更新独立的代码关联隐私草稿与最终附件，16:58:49正式提审，后台“审核中”。管理员扫码后新版功能介绍持久化保存；用户内容场景声明已据实提交。再次只读验证生产active及公开配置，无新增服务端部署或配置修改，Build ID仍为`z2lWVrIDYPXzD1LpE1MUS`。
- 2026-10-14 14:58:49（北京时间）：经运营者授权，重新上传最终1.2.1开发包，1118347字节，CLI回执成功；公开隐私信息及页面用语统一为最新稿。未完成微信后台提审。
- 2026-10-14 15:01:14（北京时间）：经运营者明确授权，部署本次1.2.1配套服务端修复到192.168.1.9，并按“全部使用最新版本”要求把生产两项公开隐私配置更新为2026-10-14及含EdgeOne的完整处理方。Mac测试202项、两套类型检查和构建通过，Linux候选服务12项隔离验证通过后切换；停服至就绪约5.12秒，数据库quick_check正常，账号/文档/会话/调用记录数量均与切换前一致。源站及公网返回新配置，API no-store且本次EdgeOne MISS；未改nginx、域名或旧主机。已备份数据库、配置及代码，清除临时验证环境；部署回执在 `/opt/tingjian/deployments/`。微信后台指引和代码审核仍需按1.2.1清单提交，不能把此次生产更新写成平台已审核通过。
- 2026-10-14：追加隐私审查及本地整改交接。仅只读核对新生产相关配置、备份目录和日志轮换，未修改生产配置或数据。当前公开隐私版本仍为2026-10-13；具体测试、未完成事项及平台访问限制见审查记录。
- 2026-10-13：生产迁移到 192.168.1.9（EdgeOne → :11311 → nginx → systemd `tingjian`）；导入旧服务器数据库；启用运营后台；朗读切到腾讯云；DeepSeek 恢复；小程序 1.2.0（含 WechatSI 0.3.10）上传为开发版本。
- 2026-10-13 17:26（北京时间）：经运营者同意，仅更新新生产服务器 `/opt/tingjian/runtime.env` 的隐私版本和处理方两项，重启 `tingjian` 后状态为 active，源站与公网返回新值且 `configured=true`。修改前已核对小程序登录使用服务器下发的隐私版本。原配置备份为 `/opt/tingjian/backups/runtime-env-before-privacy-20261013-20261013T092646Z.bak`（600 root:root，仅留服务器）；现配置仍为 640 root:tingjian。未修改用户数据库、模型配置、nginx、域名或旧服务器。
- 2026-10-13 17:29（北京时间）：小程序隐私页同步新版说明后重新上传开发版 1.2.0，CLI 与微信后台刷新均确认成功；194 项测试通过，模拟器隐私页已显示新的生产配置。尚未正式提交代码审核或发布，当前线上版本仍为 1.1.0。
- 2026-10-13 17:43:22（北京时间）：经运营者确认，提交小程序 1.2.0 代码审核，后台已显示“审核中”。提审时发现其关联隐私草稿仍旧，已同步为当天生效的头像昵称、AI 调用日志、腾讯云 TTS 与 WechatSI 说明并替换同版补充文件，刷新验证保存成功。已说明微信一键登录和审核测试路径，无独立测试账号密码。平台提示预计 1–7 天审核，可能延长；尚未执行正式发布，线上仍为 1.1.0。本次没有再次修改生产服务器。
