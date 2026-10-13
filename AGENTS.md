# 听见 · 项目须知

- **生产服务器、部署方式、发布流程和交接信息见 [`docs/deployment.md`](docs/deployment.md)，动生产前先读。** 2026-10-13 起生产在 `192.168.1.9`（经 EdgeOne 回源 `ipv4.instser.cn:11311`），旧服务器 `2.26.200.160` 已不承接流量；`.local/deployment-audit.json` 是过时的历史记录。
- 改动生产服务器、域名、配置或数据后，必须更新 `docs/deployment.md` 并追加变更记录。生产操作先征得运营者同意。

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
