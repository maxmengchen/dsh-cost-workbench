<div align="center">

<img src="icon.svg" alt="Token 账本图标" width="88" />

# Token 账本（dsh-cost-workbench）

**只读本机会话日志，把每个会话的估算费用、工具归因和优化建议摆进一本账本。**

一个 DeepSeek Harness（DSH）插件：估算所有会话的费用、拆解单会话明细、归因到工具 / 插件，<br />
并用分级方法给出可一键实施的优化建议。全部计算都在本机完成，不联网、不改会话文件。

[![CI](https://img.shields.io/github/actions/workflow/status/maxmengchen/dsh-cost-workbench/ci.yml?branch=main&style=flat-square&label=CI&logo=githubactions&logoColor=white)](https://github.com/maxmengchen/dsh-cost-workbench/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/maxmengchen/dsh-cost-workbench?style=flat-square&label=release&color=1f6f5c)](https://github.com/maxmengchen/dsh-cost-workbench/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.15-339933?style=flat-square&logo=node.js&logoColor=white)](#开发与测试)
[![UI languages](https://img.shields.io/badge/UI-10%20languages-6f5bd6?style=flat-square)](#功能)

<br />

<a href="#快速开始"><img alt="快速开始" src="https://img.shields.io/badge/%E5%BF%AB%E9%80%9F%E5%BC%80%E5%A7%8B-1f6f5c?style=for-the-badge" height="40" /></a> <a href="https://github.com/maxmengchen/dsh-cost-workbench/releases"><img alt="更新日志" src="https://img.shields.io/badge/%E6%9B%B4%E6%96%B0%E6%97%A5%E5%BF%97-2f81f7?style=for-the-badge" height="40" /></a>

<br />

<a href="docs/screenshot-overview.png"><img src="docs/screenshot-overview.png" alt="Token 账本总览页：估算总费用、免费模型已省、最近 14 天每日费用柱状图与模型费用 Top" width="1000" /></a>

<sub>总览页——截图使用虚构的演示数据，不含任何真实会话内容。费用是根据日志 token 用量估算的数值，不是账单。</sub>

</div>

> **费用是估算，不是账单**：按日志里的 token 用量 × 单价表算出，第三方渠道的实际扣费可能不同，详见[「费用口径与局限」](#费用口径与局限)。
>
> **English in short** — dsh-cost-workbench is a local-only DeepSeek Harness (DSH) plugin. It reads your own session logs, estimates every session's cost from a built-in DeepSeek price table (or your own `overrides`), attributes cost to tools, tracks free models and the money they save, and turns the numbers into ranked suggestions with one-click fixes. Nothing is uploaded and session files are never modified. The UI ships in 10 languages (简体中文, 繁體中文, English, 日本語, 한국어, Deutsch, Français, Español, Português, Русский). The full documentation below is in Chinese.

## 这是什么

DSH 把每次会话的模型调用、token 用量和工具调用记在本地日志里。Token 账本读取这些日志，按内置的 DeepSeek 参考价（或你自己的 `overrides`）估算每一步的费用，然后：

- 在**总览**给出全盘估算费用、每日趋势、模型 Top 与免费模型已省；
- 在**会话**逐条列出明细，下钻到最贵的步骤；
- 在**工具与插件**把每一步的模型费用均摊到工具名上，看清钱花在了哪里；
- 在**优化建议**按优先级列出问题，每条给出 2–4 个分级方法和一键按钮。

## 目录

- [这是什么](#这是什么)：一句话说清它做什么
- [快速开始](#快速开始)：一条命令安装
- [界面预览](#界面预览)：四张界面截图（虚构演示数据）
- [功能](#功能)：总览、会话、工具与插件、优化建议、设置五个标签页
- [安装与卸载](#安装与卸载)：五种安装方式与卸载
- [自定义单价](#自定义单价dshcost-workbenchjson)：`~/.dsh/cost-workbench.json` 与内置参考价
- [费用口径与局限](#费用口径与局限)：费用怎么算、哪些不算
- [优化建议规则](#优化建议规则)：10 类建议的触发条件、严重度与方法
- [本机接口](#本机接口)：宿主注册的本机 HTTP 路由
- [隐私](#隐私)：读什么、写什么
- [开发与测试](#开发与测试)：没有第三方依赖，`npm test`
- [已知限制](#已知限制)：估算边界与注意事项
- [License](#license)：MIT

## 快速开始

先**完全退出 DSH 桌面版**（不是关窗口，是退出进程），然后在终端执行一条命令：

```bash
dsh plugin --profile desktop add github:maxmengchen/dsh-cost-workbench
```

重新打开 DSH 桌面版，左侧栏点「Token 账本」就能用。仓库是公开的、不需要登录，但本机要有 `git`；运行需要 Node.js ≥ 22.15（用到内置 zstd 解压）。本地目录、离线 tgz、离线脚本与手动安装见[安装与卸载](#安装与卸载)。

## 界面预览

以下截图使用**虚构的演示数据**（编造的会话标题、工作区路径、会话 ID、模型调用与费用）在隔离环境中生成，不包含任何真实用户数据，仅用于展示界面（截图拍摄于 0.2.x 中文界面，0.3.0 起新增「设置」标签页与多语言，0.3.1 起总览新增「免费模型已省」与「免费模型」区块，0.3.2 起「模型费用 Top」可切换费用 / Token 视图、免费模型区块可手动添加模型，0.3.3 起免费模型区块也可切换费用 / Token 视图，0.3.4 起优化建议改为「分级方法 + 一键实施按钮」，0.3.5 起配置片段直接显示在卡片里并按模型填入内置参考价，见下文）。

| 总览 | 会话列表 |
| --- | --- |
| ![总览](docs/screenshot-overview.png) | ![会话列表](docs/screenshot-sessions.png) |
| 单会话明细 | 优化建议 |
| ![单会话明细](docs/screenshot-session-detail.png) | ![优化建议](docs/screenshot-suggestions.png) |

## 功能

左侧栏「Token 账本」打开后分五个标签页：**总览**、**会话**、**工具与插件**、**优化建议**、**设置**。

### 总览

给出估算总费用、**免费模型已省**（按参考价估算这些免费调用原本要花的钱）、会话数、模型调用次数、缓存命中率、工具调用与归因费用、未定价 token 占比；费用构成（工具归因 / 对话生成）；最近 14 天每日费用柱状图。

- **模型费用 Top 8**：只列付费模型；卡片右上角可切换「费用 / Token」——Token 视图列出全部模型（含免费与未定价），按总 token 降序显示模型名、免费 / 未定价徽标、总 token 与占比、输入（含缓存）与缓存命中率、输出、调用次数与未定价次数。
- **最贵的会话 Top 5**。
- **免费模型**：单独列出每个免费模型的调用次数、token、缓存命中与已省金额；没有参考价的免费模型标注「参考价未知」，对应调用次数和 token 单独提示、不计入已省金额。区块右上同样可切换「费用 / Token」——Token 视图按免费调用的 token 降序显示各免费模型的 token 数与占全部免费调用 token 的比例、调用次数与缓存命中；旁边的**「添加免费模型」**按钮可从用过的付费模型里点选，或手动输入 `渠道/模型` 加入免费列表。

### 会话

全部会话列表，可按费用、最近更新、模型调用、Token 总数、工具调用排序，支持搜索标题 / 会话 ID / 工作区。点任意一行进入**单会话明细**：

- 该会话的费用、调用次数、缓存命中率、工具调用、Token 合计；
- 费用构成；
- 模型构成（每个模型 / 渠道的调用次数、Token、费用、未定价次数；免费模型另外标注「免费，省 ¥x」或「免费（参考价未知）」）；
- 工具 / 插件费用归因（调用次数、出错次数、归因费用）；
- 最贵的 30 个步骤（轮次、步骤、模型、token 拆分、涉及工具、单步费用）；
- 直接关联本会话的优化提示。

### 工具与插件

所有工具 / 插件按归因费用排序，展示调用次数、出错次数与失败率、平均耗时、涉及会话数、归因费用与占比；支持搜索。`mcp__` 开头的名称标为 MCP，其余标为“工具 / 插件”。

### 优化建议

按优先级（高 → 中 → 低 → 提示）再按涉及金额排序。每条建议都附带 2–4 个「可以这样做」的方法，按 **推荐 / 备选 / 进阶** 排序，每个方法写明具体做法，并配一个一键按钮：

- **设为免费**：把建议涉及的模型直接写入 `cost-workbench.json` 的 `overrides` 为 `"free"` 并立即重算；
- **复制话术或配置片段**：一键复制到剪贴板，再粘贴到输入框或配置文件；「按实际单价写入配置」的片段会直接显示在卡片里，其中 DeepSeek Flash / Pro 已按内置参考价填好 `[谷价, 峰价]`，其它未定价模型给示例数字，改成实际单价即可；
- **打开会话**：跳转到对应会话。

`low-cache` 的「换渠道」方法只给步骤、没有按钮。只要有模型调用记录，还会附带一条「上下文效率」类（`chat-habits`）的通用建议「与 Agent 协作的上下文策略：把每一轮 Token 花在刀刃上」：先用你的数据说明模型调用次数、输入 / 输出比例与缓存命中，再给出 4 个方法（推荐：用任务模板开场；备选：一个会话只做一件事、纠偏一次给全；进阶：大任务分段 + 重复活写脚本），其中 3 个话术模板可一键复制。

### 设置

界面语言、自动刷新间隔、数据缓存时长三项，点「保存设置」立即生效并写入本机；「恢复默认」一键回到“跟随 DSH / 30 秒 / 30 秒”。

### 其他行为

- **多语言**：界面支持 10 种语言——简体中文（zh-CN）、繁體中文（zh-TW）、English、日本語、한국어、Deutsch、Français、Español、Português、Русский。可在「设置」里切换，工作台内的标题、标签、文案与优化建议会立即换成所选语言；默认“跟随 DSH”按浏览器 / 系统语言自动匹配（如 `zh-TW` / `zh-Hant` → 繁體中文，`en-US` → English），匹配不到时回落到简体中文。
- **自动刷新与缓存**：自动刷新间隔可选 关闭 / 10 秒 / 15 秒 / 30 秒 / 1、2、5、10 分钟（默认 30 秒），数据缓存时长可选 不缓存 / 10 秒 / 30 秒 / 1、2、5 分钟（默认 30 秒）。自动刷新只在页面可见时静默拉取数据，并同步更新已打开的单会话明细；缓存有效期内重复请求直接复用上次结果，点「重新扫描」不受缓存限制，强制重新扫描有变化的会话并重算。
- **设置文件**：保存在 `cost-workbench.settings.json`（与自定义单价文件同目录，默认 `~/.dsh`），只影响本机；文件不存在时使用默认值。
- **手动添加免费模型**：免费模型区块的「添加免费模型」会把所选模型写进自定义单价文件 `cost-workbench.json` 的 `overrides` 为 `"free"`（等价于手工编辑），并立即清空计价缓存；保留文件里的其它字段，文件损坏时不覆盖并报错。
- 只读取 `<DSH_HOME>/sessions/<workspace-slug>/<session-id>/session.v4.jsonl.zstd`，不写回任何会话文件。
- 首次全量扫描需要几秒（约 184 个会话 / 154 MB 时约 5 秒），之后只重新解析文件大小或修改时间变化的会话。

## 安装与卸载

本仓库是一个标准的 DSH 插件包（`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，客户端为 `client.js`，无需构建）。下面几种方式任选其一，**装完都要完全退出并重新打开 DSH 桌面版才生效**。

> `dsh plugin --profile <名字> add <来源>` 是 DSH 自带的安装命令，会自动改 profile 的依赖、`dsh.profile.bundles`、锁文件并安装 `node_modules`。桌面版的 profile 由桌面版独占管理，**运行前请先完全退出桌面版**（不是关窗口，是退出进程）。`--profile` 换成 `web` / `tui` 等就是装到别的 profile。

### 方式一：从 GitHub 一条命令安装（推荐）

```bash
dsh plugin --profile desktop add github:maxmengchen/dsh-cost-workbench
```

等价的写法（效果一样，哪个通用哪个）：

```bash
dsh plugin --profile desktop add git+https://github.com/maxmengchen/dsh-cost-workbench.git
```

- 仓库是公开的，不需要登录或配置 Git 凭据，但需要本机装有 `git`。
- 升级：再执行一次同一条命令即可拉取 `main` 分支最新提交；想锁定版本就写成 `github:maxmengchen/dsh-cost-workbench#<commit>`。
- 想下载源码或压缩包：`https://github.com/maxmengchen/dsh-cost-workbench`（压缩包 `…/archive/refs/heads/main.tar.gz` 解压后 `package.json` 在顶层，对应下面「方式三」里的 `package/` 目录）。

### 方式二：本地目录 `link:` 安装（改代码后重启即生效）

先克隆再链接；已经下载或解压了本仓库时，直接链接那个目录也可以：

```bash
git clone https://github.com/maxmengchen/dsh-cost-workbench.git
dsh plugin --profile desktop add link:C:/Users/<you>/Documents/deepseek-harness/default-workspace/dsh-cost-workbench
```

- `link:` 会在 profile 的 `node_modules` 里建一个指向本目录的链接（Windows 是 junction），适合改插件本身。
- 官方 `dsh plugin remove` 卸载 `link:` 依赖时不会删这个链接；卸载后如果还在，手动删 `~/.dsh/profiles/desktop/node_modules/dsh-cost-workbench`，或用方式四的 `--uninstall`。

### 方式三：离线安装包（tgz）

每个 [Release](https://github.com/maxmengchen/dsh-cost-workbench/releases) 的 Assets 里都附了对应版本的 `dsh-cost-workbench-<版本>.tgz` 和 `.sha256` 校验和，可以直接下载后按下面最后一条命令安装，不需要自己打包。

想在本机自己打包时，在能访问本仓库的机器上到本仓库目录执行：

```bash
npm pack
# 生成 dsh-cost-workbench-0.4.0.tgz（版本号以 npm pack 的输出为准）
```

把 tgz 拷到目标机器，然后：

```bash
dsh plugin --profile desktop add file:C:/path/to/dsh-cost-workbench-0.4.0.tgz
```

- 装完后不依赖本仓库目录，删掉 tgz 也没关系；升级时重新打包再 `add file:…` 覆盖即可。
- 也可以跳过打包，直接让 dsh 从 GitHub 的归档压缩包安装：

  ```bash
  dsh plugin --profile desktop add https://github.com/maxmengchen/dsh-cost-workbench/archive/refs/heads/main.tar.gz
  ```

  或者先把 `https://github.com/maxmengchen/dsh-cost-workbench/archive/refs/heads/main.tar.gz` 下载下来，再 `add file:…`（解压后 `package.json` 在 `package/` 目录里）。

### 方式四：离线脚本（不依赖 pnpm、不联网）

本仓库自带 `scripts/install.mjs`，只用 Node 自带模块直接改 profile 的 4 处：

1. `package.json` 的 `dependencies` 加 `"dsh-cost-workbench": "link:<本目录>"`（已有键有序时按字母序插入）；
2. `package.json` 的 `dsh.profile.bundles` 追加 `"dsh-cost-workbench"`；
3. `pnpm-lock.yaml` 的 importer `.` 里补上 `dsh-cost-workbench` 条目（没有锁文件就跳过并提示）；
4. `node_modules/dsh-cost-workbench` 建指向本目录的链接（Windows 用 junction，无需管理员权限）。

```bash
node scripts/install.mjs                     # 装进默认的 desktop profile（~/.dsh 或 $DSH_HOME）
node scripts/install.mjs --profile web       # 装进别的 profile
node scripts/install.mjs --dry-run           # 只预览会改什么，不动文件
node scripts/install.mjs --uninstall         # 卸载：移除依赖、bundles 条目、锁条目和链接
node scripts/install.mjs --dsh-home D:/dsh-data --profile desktop   # DSH 主目录不在默认位置时
```

- 也可以 `npm run profile:install` / `npm run profile:uninstall`（= `node scripts/install.mjs`，需要额外参数时直接调 `node`）。
- 每次真正修改前，被改的文件都会备份成 `package.json.bak-cost-workbench-<时间>`、`pnpm-lock.yaml.bak-cost-workbench-<时间>`（和原文件同目录）；重复运行是幂等的，已经是目标状态就什么都不改。
- 卸载同样会先备份；如果 `node_modules/dsh-cost-workbench` 是真实目录（比如 pnpm 安装的），脚本不会删它，只给出提示。
- 脚本要在本仓库目录里运行（它链接的是本目录）；tgz 解压后的 `package/` 目录里也有这份脚本。
- 同样要**先完全退出 DSH 桌面版**再运行。

### 方式五：完全手动

不想用命令行工具时，直接改 `~/.dsh/profiles/desktop`（示例路径，换成自己的）：

```jsonc
// package.json
"dependencies": {
  "dsh-cost-workbench": "link:C:/Users/<you>/Documents/deepseek-harness/default-workspace/dsh-cost-workbench"
},
"dsh": { "profile": { "bundles": [ "…", "dsh-cost-workbench" ] } }
```

再在 `pnpm-lock.yaml` 的 `importers` → `.` → `dependencies` 下补上（`version` 是相对 profile 目录的路径）：

```yaml
      dsh-cost-workbench:
        specifier: link:C:/Users/<you>/Documents/deepseek-harness/default-workspace/dsh-cost-workbench
        version: link:../../../Documents/deepseek-harness/default-workspace/dsh-cost-workbench
```

最后让 `node_modules/dsh-cost-workbench` 指向本目录：在 profile 的 `node_modules` 目录里执行 `mklink /J dsh-cost-workbench C:\…\dsh-cost-workbench`（cmd），或在 PowerShell 里 `New-Item -ItemType Junction -Path <链接路径> -Target <本目录>`。重启 DSH 桌面版生效。

### 卸载

```bash
dsh plugin --profile desktop remove dsh-cost-workbench   # 官方方式
node scripts/install.mjs --uninstall                    # 离线脚本方式（在本仓库目录里运行）
```

- 官方 `remove` 会移除 `dependencies`、`bundles` 和锁文件条目；`link:` 安装时 `node_modules/dsh-cost-workbench` 链接可能残留，确认已退出桌面版后手动删掉即可。
- 手动安装的按上面的步骤反向删掉 4 处。
- 本插件不写任何全局状态，卸载后不残留数据（`~/.dsh/cost-workbench.json` 是你自己的单价配置，不会被改动，不需要时自行删除）。


插件配置（`cordis.patch.yml` 里的 `config`）都是可选的：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `sessionsDir` | `<DSH_HOME>/sessions` | 会话日志目录 |
| `configPath` | `<DSH_HOME>/cost-workbench.json` | 自定义单价文件 |
| `ttlMs` | `30000` | 宿主缓存时间（毫秒） |

`DSH_HOME` 未设置时默认是 `~/.dsh`。

## 自定义单价：`~/.dsh/cost-workbench.json`

文件可选；不存在时只用内置参考价。修改后回页面点「重新扫描」即可生效（不需要重启）。

```json
{
  "overrides": {
    "a100million/deepseek-v4.1-flash-free": "free",
    "xiaohao100millionseek/deepseek-v4.1-flash-free": "free",
    "freellmapi/nemotron-3-ultra-550b": "free",
    "some-free/*": { "free": true, "hit": 0.1, "miss": 2, "out": 8 },
    "ali/deepseek-v4.1-flash-1017": { "hit": [0.05, 0.1], "miss": [1.5, 3], "out": [6, 12] },
    "qiniuyun/*": { "hit": 0.1, "miss": 2, "out": 8 },
    "*/deepseek-v4.1-flash": { "hit": 0.02, "miss": 1, "out": 4 },
    "some-model": { "hit": 0.02, "miss": 1, "out": 4 },
    "*": "free"
  },
  "holidays": ["2026-10-01", "2026-10-02"]
}
```

- 键是 `provider/model`（就是页面“模型 / 渠道”里显示的 `a100million / deepseek-v4.1-flash-free` 去掉斜杠两侧空格）；**不带斜杠时只按模型名匹配**。
- 匹配优先级：**精确的 `provider/model` > `provider/*` > `*/model` > 仅 `model` > `*`**。
- 值可以是：
  - `"free"`（或 `0`、`false`、`{ "free": true }`）：单价全为 0，调用算作已定价、费用 0，并计入“免费模型”统计。节省金额按参考价估算：优先用内置 Flash / Pro 参考价（如果模型名命中），否则没有参考价、只计数不估算；
  - `{ "free": true, "hit": …, "miss": …, "out": … }`：仍然免费，但把 `hit` / `miss` / `out` 当作**参考价**来估算“原本要花多少钱”（适合给没有内置参考价的免费模型，例如 `qiniu/conatus-free` 这类）。格式同下面的单价（数字或 `[谷价, 峰价]`）；参考价无效时依旧免费，只是不估算节省金额；
  - `{ "hit": …, "miss": …, "out": … }`：分别是缓存命中输入、未命中输入、输出的单价，单位 **元 / 百万 token**。每项可以是数字（峰谷同价），也可以是 `[谷价, 峰价]` 两元数组；省略的项按 0 计。显式单价优先于“按名称免费”：名字里带 `free` 的模型只要在覆盖价里给了单价，就照常计费；
  - 也接受别名 `cacheHit`、`cacheMiss`、`input`、`output`。
- `holidays`：`YYYY-MM-DD` 日期数组（北京时间），列出的日期全天按谷价；周末始终按谷价。
- 无效条目不会生效，会在页面顶部的“单价配置提示”里列出原因；整个文件不是合法 JSON 时继续用内置价并提示错误。
- 也可以在页面里操作：总览的「免费模型」区块右上角点「添加免费模型」，从用过的模型里选或手动输入 `渠道/模型`，等价于往 `overrides` 写入 `"<key>": "free"`（如果该模型原来有自定义单价，会被 `"free"` 覆盖）。
- 没有匹配到任何单价、也不是内置的 DeepSeek Flash / Pro 模型 → 记为**未定价**：只统计 token，**不按 0 元计入费用**，并单独显示未定价次数与 token 占比。

### 内置参考价（单位：元 / 百万 token，[谷价, 峰价]）

| 模型族 | 缓存命中输入 | 未命中输入 | 输出 |
| --- | --- | --- | --- |
| DeepSeek Flash | 0.02 / 0.04 | 1 / 2 | 4 / 8 |
| DeepSeek Pro | 0.15 / 0.3 | 4.5 / 9 | 13.5 / 27 |

- 仅按**模型名**匹配：名字里含 `deepseek` 且含独立的 `flash` 或 `pro`（例如 `deepseek-v4.1-flash`、`deepseek-v4.1-pro`、`deepseek-v4.1-flash-free`、`deepseek-v4.1-flash:free`），**不区分 provider**。单词边界认 `-`、`_`、`/`、`.`、`:`，所以 OpenRouter 风格的 `:free` 后缀也能命中。所以第三方中转的 DeepSeek 模型也会按官方参考价估算——这时建议会提醒你核对，或在上面的文件里把它们设为 `"free"` / 实际单价。名字里只有 `deepseek` 而没有 `flash` / `pro` 的（如 `deepseek-chat`、`deepseek-reasoner`）算未定价，可在覆盖价里自己配。
- **名字带 `free` 的模型自动免费**：模型名（最后一个 `/` 之后的部分）里带独立的 `free` 词元的，例如 `deepseek-v4.1-flash-free`、`qiniu/conatus-free`、`deepseek/deepseek-v4.1-flash:free`（OpenRouter 风格），即使命中了 Flash / Pro 也不会按内置价收费，而是自动按免费计（费用 0、标为“按名称免费”），并单独计入总览的「免费模型」。`free` 前后不能紧挨字母或数字（`freeway`、`cofree`、`free2` 不算），渠道名里的 `free` 不算。
  - **名字里没有 `free` 的免费模型**（本地 Ollama / LM Studio 模型、免费渠道、免费活动等）不会被自动识别：默认按内置价估算或记为未定价。在覆盖价里按渠道或模型显式写 `"free"`，例如 `"ollama/*": "free"`、`"my-free-channel/model-name": "free"`；只想给某些模型免费就别用 `provider/*`，写精确的 `provider/model`。
  - **名字里带 `free` 但其实收费的模型**：覆盖价优先，在覆盖价里给它写实际单价，就照常计费、不再算作免费。
  - **免费但没有参考价的模型**（多数非 DeepSeek 的开源免费模型）：只统计调用次数与 token，显示“参考价未知”。想要估算节省金额，就用 `{ "free": true, "hit": …, "miss": …, "out": … }` 给一个参考价。
  - 一句话：按名称免费只是启发式，不是渠道的真实资费；想完全自己控制，就在覆盖价里显式写 `"free"` 或实际单价。
  - **节省金额怎么算**：用同一事件的北京时间峰谷、按参考价算出“如果按参考价收费要花多少钱”。参考价来源：模型名命中内置 Flash / Pro 时用内置参考价；没有命中的（如 `qiniu/conatus-free`）可以在覆盖价里写 `{ "free": true, "hit": …, "miss": …, "out": … }` 给一个参考价；都没有时只统计调用次数和 token，显示“参考价未知”，不计入已省金额。
  - 节省金额是**参考价估算，不是账单**，也不代表实际省下了这么多钱。
- 高峰时段：北京时间周一至周五 9:00–12:00、14:00–18:00；其余时段、周末与 `holidays` 为谷价。节假日不会自动识别，请自己写进 `holidays`。
- 价格最后核对：2026-12-15。官方调价后请自行用 `overrides` 覆盖。

## 费用口径与局限

- **费用来源**：只统计会话里 `assistant/message` 事件附带的 `usage`。
  - 未命中输入 = `inputTokens + cacheWriteTokens`，按“未命中输入”单价计；
  - 缓存命中输入 = `cacheReadTokens`，按“命中输入”单价计；
  - 输出 = `outputTokens`（已包含推理 token，不重复计算）；
  - 全部按该事件的时间（北京时间）决定峰谷。
- 标题生成、网页搜索等**单独的 LLM 请求**即使有独立计费也不在本插件统计内。
- 没有 `usage` 字段或 usage 各项全为 0 的 `assistant/message` 记为“无 usage”，不产生费用；重试的失败尝试（`assistant/attempt` 失败、`llm/retry`）单独计数，不产生用量。
- **工具 / 插件费用归因**：同一步（`turn + step`）里发起了工具调用时，这一步的模型费用按该步的 `tool/call` 数量**均摊**到工具名上；没有工具调用的步骤归入“对话生成”。这只是“哪一步、为了哪个工具花了钱”的归因，**不是工具自身的收费**（插件订阅费、MCP 服务费等不在日志里，看不到）。同一步多次调用同一工具时每次各得一份。
- 工具耗时 = `tool/result` 与对应 `tool/call` 的时间差；重复的结果事件会被忽略。出错 = `tool/result` 的 `message.isError === true`。
- 所有金额四舍五入到 6 位小数存储；页面显示两位小数（小于 1 元显示四位）。
- 费用集中度、缓存优化金额等建议中的金额是估算或上界（如“未命中全命中最多可省”），不是承诺。

## 优化建议规则

| kind | 触发条件 | 严重度 |
| --- | --- | --- |
| `expensive-step` | 每个会话最贵的一步（≥ ¥0.2），再取全盘前三 | 单步 ≥ ¥5 高；≥ ¥1 中；其余低 |
| `low-cache` | 模型输入 ≥ 200 万 token、缓存命中率 < 20%、未命中差价 ≥ ¥0.05，按差价取前三 | 差价 ≥ ¥5 高；≥ ¥0.5 中；其余低 |
| `unpriced` | 存在未定价模型 | 提示 |
| `reference-pricing` | 非 DeepSeek 官方渠道的 DeepSeek 模型按官方参考价估算，占估算费用 ≥ 10% | 提示 |
| `concentration` | 最贵会话占 ≥ 20%，或前三占 ≥ 50% | 中 |
| `tool-cost` | 归因费用最高的工具（占比 ≥ 8% 或金额 ≥ ¥1） | 占比 ≥ 20% 中；否则低 |
| `tool-calls` | 调用次数最多的工具 ≥ 50 次，且它不是归因费用最高者 | 低 |
| `tool-errors` | 工具调用 ≥ 5 次、出错 ≥ 2 次、失败率 ≥ 20%，按出错次数最多取两个 | 失败率 ≥ 40% 中；否则低 |
| `retries` | 存在模型重试 | 总次数 ≥ 20 高；≥ 5 中；其余低 |
| `chat-habits` | 有模型调用记录（≥ 1 次且 token > 0）；不绑定具体会话，总览的优化建议里总会附带一条 | 提示 |

- 免费模型（费用 0、未命中差价 0、不计入估算费用）不会触发 `low-cache`、`unpriced`、`reference-pricing` 这三条建议。
- **方法列表**：每条建议都带 `methods` 数组（2–4 项），每项为 `{ id, rank, title, text, cta, action }`：`id` 形如 `<kind>:m1`；`rank` 为 `best`（推荐）/ `alt`（备选）/ `extra`（进阶），数组按此顺序排列；`title` / `text` 是方法与具体做法，随 `lang` 参数切换语言；`cta` 是按钮文字；`action` 是一键动作，取值：
  - `{ type: 'free', keys: ['渠道/模型', …] }`——逐个调用 `POST /api/free-models` 写入免费覆盖（`unpriced` 与 `reference-pricing` 的推荐方法）；
  - `{ type: 'copy', text, preview? }`——把 `text` 复制到剪贴板（收尾 / 压缩上下文 / 任务模板 / 纠偏模板 / 工具使用话术 / `overrides` 配置片段）；`preview: true` 时卡片里还会直接展示 `text`（当前用于「按实际单价写入配置」的配置片段：DeepSeek Flash / Pro 按内置参考价写入 `[谷价, 峰价]`，其它未定价模型写入示例数字 `{ "hit": 0.02, "miss": 1, "out": 4 }`）；
  - `{ type: 'session', sessionId }`——打开对应会话；
  - `null`——仅给步骤、不提供按钮（当前只有 `low-cache` 的换渠道方法，`cta` 为空字符串）。
- `chat-habits` 的 4 个方法：用任务模板开场（`best`，复制任务模板）、一个会话只做一件事（`alt`，复制收尾模板）、纠偏一次给全（`alt`，复制纠偏模板）、大任务分段 + 重复活写脚本（`extra`，复制新会话交接模板）；单会话明细里只包含绑定到该会话的建议，所以不会重复出现。

## 本机接口

宿主入口 `index.js` 通过 DSH 的 `webServer` 注册本机路由（前缀 `/dsh-cost-workbench`），**只允许回环地址**，响应带 `cache-control: no-store`；除保存设置（GET / POST）与添加免费模型（仅 POST）外只接受 GET：

| 路径 | 说明 |
| --- | --- |
| `GET /dsh-cost-workbench/api/overview[?refresh=1][&lang=en]` | 总览：`totals`（含 `freeCalls`、`freeTokens`、`freeSaved`、`freeUnknownCalls`、`freeUnknownTokens`）、`models`、`freeModels`（免费模型，按已省金额降序）、`tools`、`days`、`sessions`（摘要，含同名字段）、`suggestions`、`source`、`pricing`、`lang`、`rescanned`、`scanMs` |
| `GET /dsh-cost-workbench/api/session?id=<id>[?refresh=1][&lang=en]` | 单会话：`session`（含前 30 个最贵 `steps` 与 `totalSteps`）、本会话的 `suggestions` |
| `GET /dsh-cost-workbench/api/i18n[?lang=<code>]` | 界面文案字典：`lang`（实际生效的规范语言代码）、`defaultLang`、`languages`、`messages`；未知语言回落到 `zh-CN` |
| `GET /dsh-cost-workbench/api/settings` | 当前设置：`settings`（`language`、`refreshIntervalSec`、`cacheTtlSec`）、`defaults`、`options`、`settingsPath`、`error`、`warnings` |
| `POST /dsh-cost-workbench/api/settings` | 保存设置（JSON 请求体，可只传要改的字段），校验通过后原子写入设置文件并立即生效，返回与 GET 相同的结构 |
| `POST /dsh-cost-workbench/api/free-models` | 把模型手动加入免费列表：请求体 `{ "key": "渠道/模型" }`，写入 `cost-workbench.json` 的 `overrides[key] = "free"` 并清空计价缓存；返回 `{ ok, key, configPath, created, alreadyFree, replaced }` |
| `GET /dsh-cost-workbench/api/health` | 存活检查，不扫描 |

- 非回环地址返回 403；除 `/api/settings` 的 GET / POST 与 `/api/free-models` 的 POST 外，其余方法与路由组合返回 405；会话 ID 只接受 `[A-Za-z0-9._-]` 且 ≤ 180 字符，否则 400；找不到会话返回 404。
- `refresh=1`（或 `true`）强制重扫；`rescanned` 表示本次请求是否真的触发了一次扫描；`source.changedFiles` 是本次重新解析的文件数（命中缓存时为 0）。`lang` 只影响文案语言，不触发重新扫描，也不会污染其他语言的缓存。
- `POST /api/settings`：非法 JSON 返回 400（`invalid JSON`）；字段值非法返回 400（`invalid settings`，`details` 列出每个字段的原因，设置文件不会被改动）；请求体超过 16 KB 返回 413；数组或标量请求体返回 400。`language` 取 `auto` 或 10 种语言代码（接受 `zh-Hant`、`en-US` 等别名并归一化）；`refreshIntervalSec` 为 0–3600 的整数秒；`cacheTtlSec` 为 0–3600 的整数秒。
- `POST /api/free-models`：`key` 会去掉两侧空白并把 ` / ` 归一化为 `/`；空串、控制字符、空段以及 `__proto__` / `constructor` / `prototype` 段返回 400（`invalid model key`）；坏 JSON 返回 400（`invalid JSON`），非对象请求体返回 400（`invalid request`），超过 16 KB 返回 413。配置文件是坏 JSON 或 `overrides` 不是对象时返回 400 且不改写文件；`overrides` 写入采用临时文件 + 重命名，保留其它字段。
- 某个会话文件读不了（例如正好在写入中）时跳过并在 `source.errors` 计数，之前成功解析过的结果会保留。

## 隐私

- 只读本机会话日志，不发起任何网络请求，不写回会话或 profile。
- 会写本机文件的操作只有两类：保存设置（`cost-workbench.settings.json`，只含语言、自动刷新间隔、缓存时长三项）与「添加免费模型」（只往 `cost-workbench.json` 的 `overrides` 加一条 `"<key>": "free"`，保留其它字段，坏文件不覆盖）；接口仅回环可访问；页面数据只在本机内存与浏览器里。

## 开发与测试

需要 Node.js ≥ 22.15（用到内置 zstd 解压），没有第三方依赖，不需要 `npm install`。

```bash
npm test          # node --test test/*.test.js
```

- 持续集成：`.github/workflows/ci.yml` 在每次 push 到 `main` 和每个 PR 上用 Node.js 22 在 Ubuntu 与 Windows 上运行 `npm test`。
- 问题反馈与功能建议：到 [GitHub Issues](https://github.com/maxmengchen/dsh-cost-workbench/issues) 提交；贴日志或截图前请先去掉会话标题、路径里的个人信息。

- `lib/pricing.js`：usage 归一化、峰谷判断、覆盖价解析、计价器。
- `lib/analyze.js`：`foldSession`（事件 → 会话费用画像）、`buildOverview`（汇总）、`buildSuggestions`（优化建议）。
- `lib/workbench.js`：多帧 zstd 解压、日志解析、增量扫描与缓存、设置的读写校验、`getOverview` / `getSession` / `getSettings` / `saveSettings` / `addFreeModel`（含 `normalizeOverrideKey`）。
- `lib/i18n.js` 与 `lib/locales/*.json`：10 种语言的文案字典（`zh-CN` / `zh-TW` / `en` / `ja` / `ko` / `de` / `fr` / `es` / `pt` / `ru`）、语言代码归一化与回落、占位符插值、数字与列表格式化。
- `index.js`：宿主入口与 HTTP 路由。
- `lib/client-styles.js`：样式文本；`client.js` 里已内联一份，改动样式后需要同步替换 `client.js` 中的 `STYLE_TEXT` 字符串。
- `test/*.test.js`：计价、折叠 / 汇总 / 建议、数据层、HTTP 路由、多语言字典完整性与设置读写的单元测试（使用临时目录和构造的 zstd 会话文件，不读取真实数据）。

## 已知限制

- 费用是估算，不是账单；不读取各渠道的余额或真实扣费。
- 不统计标题生成、网页搜索等独立请求；不区分内置工具与第三方插件工具（日志里只有工具名）。
- 峰谷价按事件时间判断，节假日需手动配置；DeepSeek 官方调价后内置表可能过时，用 `overrides` 覆盖即可。
- 单会话明细最多展示最贵的 30 步（总步数另行显示）；总览「模型费用 Top」的费用视图只展示付费模型费用前 8，要看全部模型请切到 Token 视图。
- 手动添加免费模型（以及建议里的「设为免费」一键实施）写入的是 `"free"` 覆盖：如果该模型原来有自定义单价对象，会被替换为 `"free"`（需要参考价估算时可再手工改成 `{ "free": true, "hit", "miss", "out" }`）。
- 优化建议的一键实施：「设为免费」会真的改写本机 `cost-workbench.json`（逐项写入，中途失败时已写入的项保留并刷新）；「复制」类按钮不会自动把内容发出去或改配置，需要你粘贴到输入框或 `overrides` 里；「换渠道」这类建议只能给步骤，没有按钮。
- 在「设置」里切换语言后，工作台内的标题、标签、文案与优化建议立即更新；宿主左侧栏的入口名由宿主在渲染侧栏时取一次，要等宿主下次重新渲染侧栏才会更新（与 DSH 内置面板的做法一致）。插件在 DSH 插件管理列表里的名称与简介仍只有简体中文 / English 两种。
- 免费判定是按模型名的启发式（独立 free 词元），不是渠道的真实资费：名字里没有 free 的免费模型、或名字带 free 的收费模型，用 `overrides` 指定。免费模型的“已省金额”是按参考价估算，没有参考价时只计数不估算。
- 升级 / 修改插件文件后需要**完全退出并重开 DSH 宿主**：服务端代码与文案字典在宿主启动时加载并缓存，只刷新页面可能出现新界面配旧数据的错位（例如界面直接显示 `ov.freeTop` 这类文案 key）。

## License

[MIT](LICENSE)

Copyright (c) 2026 dsh-cost-workbench contributors
