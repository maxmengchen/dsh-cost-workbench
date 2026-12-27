# 更新日志

## 0.3.0（2026-12-27）

- **多语言界面**：新增 10 种语言文案——简体中文（zh-CN）、繁體中文（zh-TW）、English（en）、日本語（ja）、한국어（ko）、Deutsch（de）、Français（fr）、Español（es）、Português（pt）、Русский（ru）。工作台标题、标签页、表格与卡片、优化建议（含涉及金额的文案）以及单会话明细都跟随所选语言；语言代码支持别名与扩展标签归一化（如 `zh-Hant`、`zh-TW-x-private` → zh-TW，`en-US` → en），未知语言回落到 zh-CN。字典在 `lib/locales/*.json`，逻辑在 `lib/i18n.js`。
- **新增「设置」标签页**，三项都可即改即生效并保存在本机 `cost-workbench.settings.json`（与自定义单价文件同目录，默认 `~/.dsh`；原子写入）：
  - 界面语言：跟随 DSH（按浏览器 / 系统语言自动匹配）/ 10 种语言任选；
  - 自动刷新间隔：关闭、10 秒、15 秒、30 秒、1 / 2 / 5 / 10 分钟（默认 30 秒），也接受 0–3600 的任意整数秒；只在页面可见时静默刷新，并同步更新已打开的单会话明细；
  - 数据缓存时长：不缓存、10 秒、30 秒、1 / 2 / 5 分钟（默认 30 秒），保存后立刻按新值生效；点「重新扫描」仍不受缓存限制；
  - 「恢复默认」回到跟随 DSH / 30 秒 / 30 秒。设置文件损坏或字段非法时回落到默认值，并在下次保存时修复。
- **本机接口**：新增 `GET /api/i18n?lang=`、`GET /api/settings`、`POST /api/settings`（JSON 请求体可只传要改的字段；非法值 400 并返回 `details`，坏 JSON 400，请求体超过 16 KB 返回 413）；`/api/overview` 与 `/api/session` 支持 `lang` 参数，只切换文案语言，不触发重新扫描，也不影响其他语言的缓存。除 `POST /api/settings` 外仍只接受 GET，且仅回环可访问。
- 切换语言后工作台内的文案立即更新；宿主左侧栏的入口名由宿主在渲染侧栏时读取，需等宿主下次重新渲染才会更新（与 DSH 内置面板一致）。宿主插件列表里的名称与简介仍只有简体中文 / English。
- 新增 `test/i18n.test.js`（7 项）与 `test/settings.test.js`（13 项），覆盖字典完整性 / 占位符 / 翻译抄写检查、语言归一化、设置读写校验与接口行为；全套 95 项测试通过。README 补充多语言、设置页、设置文件与新接口说明。

## 0.2.2（2026-12-27）

- 修复「一直扫描」：会话日志解码原先在压缩数据里搜索 zstd 魔数并从每个命中位置解压到缓冲末尾；在 Node 24.22（桌面版 Electron 44 内置）里，一次解压会吃掉后面所有帧，几百帧的小日志被膨胀成几百 MB 的重复文本，桌面版主进程内存暴涨、无响应。现在按 zstd 帧结构逐帧整帧解压（支持校验和、可跳过帧、跳过垃圾字节与截断的尾帧），解析快且结果正确。
- 健康检查与页面底部显示的版本号更新为 0.2.2（之前仍是 0.1.0）；新增测试校验 \`VERSION\`、\`client.js\` 页脚版本与 \`package.json\` 的 \`version\` 一致。
- README 增加界面预览截图（截图使用虚构的演示会话，不含真实数据）。

## 0.2.1（2026-12-27）

- 费用工作台改为独立公开仓库 [maxmengchen/dsh-cost-workbench](https://github.com/maxmengchen/dsh-cost-workbench)（默认分支 `main`），不再和抢单插件共用私有仓库 `maxmengchen/dsh`。
- README 安装命令更新为 `dsh plugin --profile desktop add github:maxmengchen/dsh-cost-workbench`；仓库公开后 GitHub 网页与归档压缩包链接恢复可用（也支持 `dsh plugin --profile desktop add https://github.com/maxmengchen/dsh-cost-workbench/archive/refs/heads/main.tar.gz`），删除「404 不要用 tar.gz」的提醒，并补充克隆与归档压缩包说明。

## 0.2.0（2026-12-27）

- 新增离线安装 / 卸载脚本 `scripts/install.mjs`（不依赖 pnpm、不联网）：直接改 profile 的 `package.json` 与 `pnpm-lock.yaml`，创建 / 删除 `node_modules/dsh-cost-workbench` 链接（Windows 用 junction），修改前自动备份为 `*.bak-cost-workbench-<时间>`；支持 `--profile`、`--dsh-home`、`--dry-run`、`--uninstall`，重复运行幂等。
- 新增 `profile:install` / `profile:uninstall` npm 脚本，`files` 包含 `scripts/install.mjs`。
- README「安装与卸载」改写为多种方式：GitHub 一条命令（`github:maxmengchen/dsh#cost-workbench` / `git+https://…`）、本地目录 `link:`、离线 tgz、离线脚本、完全手动。
- 新增 `test/install.test.js`（19 个测试）。

## 0.1.0（2026-12-27）

首个版本。

- 新增「费用工作台」侧栏入口与主面板：总览、会话（含单会话明细）、工具与插件、优化建议四个分区。
- 直接读取本机会话日志（`<DSH_HOME>/sessions/<workspace>/<session>/session.v4.jsonl.zstd`，多帧 zstd），按文件修改时间与大小增量解析并缓存。
- 按日志 usage 与单价表估算费用：内置 DeepSeek 官方参考价（Flash / Pro，北京时间峰谷），支持 `~/.dsh/cost-workbench.json` 覆盖价、免费标记与节假日配置；未定价模型单独统计，不按 0 元计入。
- 工具 / 插件费用归因：同一步的模型费用按该步工具调用数均摊到工具名，无工具步骤归入“对话生成”。
- 9 类优化建议：最贵单步、缓存命中率低、未定价模型、第三方渠道参考价提醒、费用集中、工具归因费用、工具调用频率、工具失败率、模型重试；按严重度与涉及金额排序，可跳转对应会话。
- 只读本机 HTTP 接口（仅回环、仅 GET）：`/dsh-cost-workbench/api/overview`、`/api/session`、`/api/health`。
- 页面每 30 秒静默刷新；支持手动重新扫描、搜索与排序。