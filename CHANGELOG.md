# 更新日志

## 0.4.0（2026-12-28）

插件更名为 **Token 账本**（英文：Token Ledger），功能与计费逻辑无变化：

- **新显示名**：中文简体「Token 账本」、繁體「Token 帳本」、英文「Token Ledger」、日文「トークン帳簿」、韩文「토큰 장부」；德、法、西、葡、俄 5 种语言直接沿用品牌名「Token Ledger」。插件内所有提到自身名称的文案（侧栏入口、分区 aria 标签、加载失败页标题、设置页说明、第三方参考价提示）均已同步。
- **DSH 侧栏入口与插件列表**：宿主侧栏（`app.nav` / `NAV_NAMES`）与插件管理列表里的名称（`locale/zh.json`、`locale/en.json` 的 `meta.title`）改为新名。升级或修改后需要**完全退出并重开 DSH 桌面版**，左侧栏才会显示新名。
- **文档与元数据**：README 标题、图标 alt、总览截图 alt 与正文中的产品名；`package.json` 的 `description`；`index.js`、`client.js`、`lib/client-styles.js` 头部注释。
- **保持不变**：包名与仓库名 `dsh-cost-workbench`、插件 id 与技术标识符、配置文件 `~/.dsh/cost-workbench.json`、接口路由 `/dsh-cost-workbench/api/*`、界面布局与功能均未改动。

## 0.3.6（2026-12-27）

仓库与文档优化，插件功能无变化：

- **持续集成**：新增 `.github/workflows/ci.yml`，每次 push 到 `main` 与每个 PR 时用 Node.js 22 在 Ubuntu 和 Windows 上运行 `npm test`（无第三方依赖，不需要安装步骤）；README 顶部加 CI 状态徽章。
- **包元数据**：`package.json` 补上 `repository`、`bugs`、`homepage`，关键词补充 `deepseek`、`cost-tracking`、`dashboard`、`i18n`；`.gitignore` 忽略 `*.tgz`（`npm pack` 的产物）。
- **README**：顶部新增 License / Node.js 徽章、一段英文简介（英文读者可快速了解项目，完整文档仍为中文）与「目录」；离线安装包示例的版本号从 `0.2.1` 更新为 `0.3.6`；「开发与测试」补充 CI 说明与 GitHub Issues 反馈入口。

## 0.3.5（2026-12-27）

- **「按实际单价写入配置」的片段改用模型对应的内置参考价**：之前无论什么模型，片段里都是写死的 `{ "hit": 0.02, "miss": 1, "out": 4 }`（只等于 DeepSeek Flash 的谷价）。现在按模型名匹配内置价目表：DeepSeek Flash 写入 `{ "hit": [0.02, 0.04], "miss": [1, 2], "out": [4, 8] }`，DeepSeek Pro 写入 `{ "hit": [0.15, 0.3], "miss": [4.5, 9], "out": [13.5, 27] }`（`[谷价, 峰价]`，与 README 的「内置参考价」表一致，可直接粘贴使用）；不在内置价目表里的未定价模型没有参考价可填，仍给一组示例数字供改成实际单价。
- **配置片段直接显示在建议卡片里**：`unpriced` 与 `reference-pricing` 的「按实际单价写入配置」方法在说明文字下方展示只读片段（复制动作新增 `preview: true`），不用先点「复制配置片段」再粘贴才知道里面是什么。
- 更新 `test/analyze.test.js`（新增 DeepSeek Pro 片段的参考价断言、`preview` 断言）与 `test/workbench.test.js`，全套 104 项测试通过。

## 0.3.4（2026-12-27）

- **优化建议给出分级方法，并支持一键实施**：每条建议不再只有一段说明文字，而是附带 2–4 个「可以这样做」的方法，按 **推荐**（`best`）→ **备选**（`alt`）→ **进阶**（`extra`）排序；每个方法有具体做法说明与一个一键动作按钮：
  - **设为免费**（`{ type: 'free', keys } `）：未定价 / 第三方参考价两类建议的推荐方法，逐个调用 `POST /api/free-models` 把相关模型写进 `cost-workbench.json` 的 `overrides` 为 `"free"`，写入后自动清空计价缓存并刷新总览；
  - **复制文本**（`{ type: 'copy', text } `）：收尾模板、压缩上下文模板、任务模板、纠偏模板、工具使用话术、`overrides` 配置片段等一键复制到剪贴板（优先 Clipboard API，失败时回退到隐藏 textarea + `execCommand`），复制后提示粘贴到输入框或配置文件；
  - **打开会话**（`{ type: 'session', sessionId } `）：费用集中、模型重试等建议直接打开对应会话查看最贵的一步或重试情况。
  - `low-cache` 的「换渠道」方法只给步骤说明、没有按钮（换渠道需要在 DSH 里自行操作），`cta` 为空。
- **建议数据结构变更**：建议对象去掉旧的 `action` 字符串字段与 `chat-habits` 的 `tips`，改为 `methods: [{ id, rank, title, text, cta, action }]`（`id` 形如 `expensive-step:m1`）。`chat-habits` 由 7 条提示改为 4 个方法：用任务模板开场（best）、一个会话只做一件事（alt）、纠偏一次给全（alt）、大任务分段 + 重复活写脚本（extra）。
- **界面**：建议卡片内新增「可以这样做」区块，每个方法带 推荐 / 备选 / 进阶 徽标与左侧色条，首个非会话类方法的主按钮高亮；执行中显示「处理中…」，完成后在每个方法下方给出成功 / 失败反馈（`role="status"`）；单会话明细里的建议同样支持一键实施，设为免费成功后同步刷新总览与当前会话明细。旧宿主返回的 `action` / `tips` 仍保留兜底渲染。
- 10 种语言字典同步重写：删除 26 个旧 key（`sug.howto`、`sug.priceNote`、各 kind 的 `.action`、`chatHabits.tip*`），新增 68 个 key（方法标题与步骤、动作按钮、模板话术、分级标签与反馈文案），共 **363 个 key**，各语言键序一致、占位符与简体中文一致。
- 更新 `test/analyze.test.js`、`test/i18n.test.js`、`test/settings.test.js`、`test/workbench.test.js`（新增 methods 结构、排序、动作类型、按钮文字与复制内容校验），全套 104 项测试通过。

## 0.3.3（2026-12-27）

- **「免费模型」区块同步支持「费用 / Token」双视图**：标题右侧（「添加免费模型」按钮旁）新增与「模型费用 Top」相同的切换按钮。费用视图保持原样（按已省金额排序，条长相对最高者，显示“省 ¥x”或“参考价未知”）；Token 视图列出全部免费模型，按免费调用的 token 降序，条长相对用量最高的免费模型，主值显示 token 数与占全部免费调用 token 的比例，副标题显示调用次数与缓存命中率；标题、提示与底部口径说明随视图切换，合计框（已省金额、调用 / token、无参考价提示）保持不变。
- 10 种语言字典各新增 3 个 key（共 321 个）：`ov.freeTopToken`、`ov.freeTopTokenHint`、`ov.freeTokenNote`；i18n 与设置测试的键数断言同步更新，全套 104 项测试通过。

## 0.3.2（2026-12-27）

- **优化建议改名、措辞更专业**：kind `chat-habits` 的显示名从「聊天省 token」改为「上下文效率」（繁体「上下文策略」），建议标题改为「与 Agent 协作的上下文策略：把每一轮 Token 花在刀刃上」；英文为 “Context efficiency” / “Context strategy for agent collaboration: make every token count”。10 种语言同步更新，规则本身与触发条件不变。
- **免费模型区块新增「添加免费模型」**：把还没被算作免费的模型手动加入免费列表——可以从日志里用过的付费模型里点选，也可以手动输入 `渠道/模型`（如 `ollama/qwen3`）。写入方式仍是自定义单价文件里的 `"overrides": { "<key>": "free" }`，不另建名单：保留文件里其它字段与覆盖项、坏 JSON 或非法结构不写盘（报错且不改动文件）、原子写入（临时文件 + 重命名），写入后立即清空计价缓存，总览立刻按免费重算；已经是免费的模型不重复写盘；原本有自定义单价的模型会被改为 `"free"`（返回 `replaced: true`）。
- **新增接口 `POST /dsh-cost-workbench/api/free-models`**：请求体 `{ "key": "渠道/模型" }`（带空格的显示形式会自动归一化为 `provider/model`；拒绝空串、控制字符、空段与 `__proto__` / `constructor` / `prototype` 段）。只允许 POST、仅回环可访问；坏 JSON / 非对象请求体 / 非法键返回 400，请求体超过 16 KB 返回 413；成功返回 `{ ok, key, configPath, created, alreadyFree, replaced }`。
- **「模型费用 Top」卡片支持「费用 / Token」双视图切换**：费用视图保持原样（付费模型 Top 8）；Token 视图列出全部模型（含免费与未定价），按总 token 降序，每行显示模型名、免费 / 未定价徽标、总 token 与占比、输入（含缓存读取与写入，并显示缓存命中率）、输出、调用次数与未定价次数，条长相对用量最高的模型；底部注明口径（Token = 输入 + 输出，免费与未定价都计入）。卡片标题、提示与底部说明随视图切换。
- 10 种语言字典各新增 16 个 key（共 318 个），键序在各语言间保持一致；新增 `test/free-models.test.js`（4 项：键归一化、写入与缓存失效、坏配置不改写、接口方法与请求体校验），更新 i18n 键数与建议标题断言；全套 104 项测试通过。

## 0.3.1（2026-12-27）

- **免费模型自动识别并单独统计**：
  - 判定规则：模型名（最后一个 `/` 之后的部分）里带独立 `free` 词元的模型自动按免费计（费用 0、未命中差价 0、来源标为 `free`，仍算已定价），例如 `deepseek-v4.1-flash-free`、`qiniu/conatus-free`、`deepseek/deepseek-v4.1-flash:free`（OpenRouter 风格）；`freeway`、`cofree`、`free2` 以及渠道名里的 `free` 不算。
  - 覆盖价优先于按名称免费：在自定义单价文件里给带 `free` 的模型写了实际单价，就照常计费；`"free"` / `0` / `false` / `{ "free": true }` 视为免费，`{ "free": true, "hit", "miss", "out" }` 里的 `hit` / `miss` / `out` 作为参考价（数字或 `[谷价, 峰价]`）用来估算节省金额；参考价无效时仍然免费，只是不估算。
  - 节省金额 `saved`：用同一事件的北京时间峰谷、按参考价算出“如果按参考价收费要花多少钱”。参考价优先取覆盖价里的 `ref`，否则用内置 Flash / Pro 参考价（`classifyBuiltin` 现在也认 `:` 分隔符，所以 `:free` 后缀能命中）；都没有时只计数、不估算。口径是**参考价估算，不是账单**。
  - 新增汇总字段：会话、模型与总计都带 `freeCalls`、`freeTokens`、`freeSaved`、`freeUnknownCalls`、`freeUnknownTokens`；`buildOverview` 返回 `freeModels`（有免费调用的模型，按已省金额降序，再按免费 token 降序）。免费模型不会进入未定价、低缓存、第三方参考价这三类建议。
- **总览界面**：统计卡片新增「免费模型已省」（总是显示：已省金额、免费调用次数与 token）；「模型费用 Top」只列付费模型；新增全宽的「免费模型（N）」区块——合计框显示已省金额、调用 / token，没有参考价的调用单独提示并说明如何补参考价；每个模型显示名称、免费徽标、调用次数 / token / 缓存命中、占比条与“省 ¥x”或“参考价未知”；区块底部写明判定规则与配置方法。
- **单会话明细**：免费模型在模型构成里追加“免费，省 ¥x”或“免费（参考价未知）”；单价提示横幅补充按名称免费的说明。
- **优化建议新增 `chat-habits`「聊天省 token」**：只要有模型调用记录（总览的建议里总会附带一条，不绑定具体会话），先用你的数据概括调用次数、输入 / 输出倍数与缓存命中占比，再给出 7 条和 agent 聊天、布置任务的具体做法：开头一次说清任务（带对照示例）、一个会话只做一件事、大任务分段推进、纠偏一次说全、别把大段内容贴进对话、按难度挑模型、重复劳动写成脚本。建议卡片支持 `tips` 列表渲染。
- **公开版兼容与说明**：界面与 README 写明“按名称免费只是启发式、自定义单价优先”；名字里没有 `free` 的免费模型（本地模型、免费渠道）或名字带 `free` 的收费模型，用 `overrides` 显式指定；多数非 DeepSeek 免费模型没有内置参考价，会显示“参考价未知”，可写 `{ "free": true, "hit", "miss", "out" }` 估算；README 补充常见情况、`chat-habits` 规则与“升级后需完全退出并重开 DSH 宿主”的说明。
- 10 种语言字典各新增 20 个 key（共 302 个），并更新单价横幅文案；新增 / 更新计价、汇总、建议、workbench 与 i18n 测试，全套 100 项通过。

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