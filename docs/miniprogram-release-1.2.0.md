# 1.2.0 release status

Checked on 2026-10-13 (Asia/Shanghai).

Historical record: on 2026-10-14 the corrected 1.2.1 development package was uploaded and its server fixes were deployed with privacy version 2026-10-14. See `miniprogram-release-1.2.1.md` for the current handoff. The current platform status of this old 1.2.0 review has not been rechecked; do not publish it as the new privacy remediation build.

## Completed

- WeChat account: 听见智能听写, AppID `wx3e5a47b0e400ec11`.
- Replaced the supplemental privacy document with `privacy-supplement-1.2.0.txt`.
- Submitted the platform privacy policy and verified the saved policy after refreshing. Both update and effective dates are 2026-10-13.
- Platform disclosures now include voluntary avatar/nickname, AI invocation metadata with 30-day retention, Tencent OCR/ASR/TTS, and WechatSI 0.3.10.
- Updated the local mini-program privacy page to match the new speech providers, avatar-storage exception, audio-link reuse, and failure/refund metadata.
- Updated the two public privacy values in the local ignored `.env.local` and, with operator approval, in production `/opt/tingjian/runtime.env` on 192.168.1.9. Restarted only systemd `tingjian`; local and public config checks passed with `configured=true`.
- Before the production change, backed up the environment on the server as `/opt/tingjian/backups/runtime-env-before-privacy-20261013-20261013T092646Z.bak` (600 root:root). Runtime configuration remains 640 root:tingjian. No user data, model settings, nginx, DNS, or old-server changes were made.
- `npm run mini:typecheck`: passed.
- `npm run mini:release`: passed; 148 files, 1054.5 KiB.
- `npm test`: 194 passed, 0 failed. Output: `.local/release-1.2.0-tests.log`.
- Opened the rebuilt project in WeChat DevTools. Home, profile, and privacy pages rendered. After the server restart, the privacy page visibly shows version 2026-10-13 and the new Tencent/DeepSeek/WechatSI processor list as well as the corrected static disclosure.
- Uploaded the corrected 1.2.0 via the documented DevTools CLI. CLI returned upload success, total package size 1,113,081 bytes; a refreshed WeChat management page confirms upload at 2026-10-13 17:29:00.
- The review form still referenced an old, separate privacy draft. Synchronized that draft with the already-effective policy, uploaded the same `privacy-supplement-1.2.0.txt`, and verified the saved fields and new attachment after refreshing. The review attachment media ID is `4736077216210780167`.
- With the operator's explicit confirmation, submitted 1.2.0 for review. WeChat displayed `已提交审核`; version management then confirmed `审核中` with submission time 2026-10-13 17:43:22.

## Current platform state

- Online: 1.1.0, published 2026-10-11 15:34:08.
- Review: 1.2.0, `审核中`, submitted 2026-10-13 17:43:22 by Ephlux.
- Development: corrected 1.2.0, uploaded 2026-10-13 17:29:00 by Ephlux. Notes: 三套主题；听写流程优化；可选头像昵称；微信同声传译与腾讯云朗读；同步隐私说明.
- Replacement upload and formal code-review submission are complete. Public version release is not complete; 1.1.0 remains online.
- WeChat estimates 1-7 days for review, possibly longer for queue congestion or complex code. This is a platform estimate, not a guaranteed completion date.

## Verification and remaining gate

- The production public endpoint `/api/mini/config`, the origin endpoint, and the rebuilt native privacy page now agree with the platform privacy policy. Verified production values:

```dotenv
MINI_PRIVACY_VERSION=2026-10-13
MINI_AI_PROCESSORS=腾讯云（OCR、ASR、TTS）、DeepSeek、微信同声传译插件 WechatSI
```

- Production moved on 2026-10-13: it now runs on `192.168.1.9` (EdgeOne → `ipv4.instser.cn:11311` → nginx → systemd `tingjian`), env file `/opt/tingjian/runtime.env`. The old `2.26.200.160` no longer serves traffic. See `docs/deployment.md` for access and the restart procedure.
- After the latest rebuild, DevTools shows 0 errors while home, profile, and privacy pages render. Component-selector and deprecated-attribute warnings remain. This session did not run a full phone smoke test or verify microphone/TTS hardware behavior.
- The operator confirmed proceeding after being informed that code review includes platform security testing against the mini-program backend with simulated user requests.

## Submitted review information

- Described the free dictation tool, three themes, merged dictation/waiting flow, optional avatar/nickname, WechatSI/Tencent TTS, updated privacy disclosure, manual/photo/AI list creation, opt-in microphone authorization, and user-confirmed answer grading. No payment, membership, recharge, AI explanation, or chat features were claimed.
- Selected login required and explicitly stated that login uses WeChat with no independent test account or password. The test-account fields explain this rather than supplying fabricated credentials. Test notes direct reviewers to log in with WeChat, create a manual word list, and test with buttons or authorized voice controls.
- Selected collection of user privacy. Left optional screenshots, video, order-center path, and expedited review unset. No unverified phone-testing claims were submitted.

## Remaining release sequence

1. Wait for WeChat review results; address any review feedback against the submitted 1.2.0 package and its associated privacy policy.
2. Confirm review approval before publishing 1.2.0. Until the separate release action is completed, 1.1.0 remains the public version. No automatic release or recurring monitoring has been configured.

Existing user edits in `docs/miniprogram-release-1.1.0.md` and the existing `tingjian-themes.zip` were preserved.
