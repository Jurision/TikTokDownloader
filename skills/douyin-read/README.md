# douyin-read

Windows 下的可选只读集成。保留原下载器、收藏同步脚本和评论工具的调用方式。这个目录不会自动安装、注册服务、替换其他 Skill 或更改定时任务。项目根目录的旧 dy.ps1 会打开报告，后台操作请使用本目录的 scripts/dy.ps1。

## 组件和依赖

| 功能 | 实现 |
| --- | --- |
| 评论与 HTML 报告 | 当前分支 src、tools/fetch_comments.py 和 tools/make_report.py |
| 作品和播放流 | 独立的 [TikTokDownloader 详情源码](https://github.com/JoeanAmier/TikTokDownloader/tree/4782d7faf6)，使用当前分支的 Python 环境 |
| 近期分享 | [douyin-im](https://github.com/zhinjs/douyin-im) 1.1.0，独立授权 |
| 收藏、账号状态、可选分享查询 | [DouyinDataReview](https://github.com/ZhangYukwiver/DouyinDataReview) 1.55.1 的 collector 和本地 stdio 包装 |
| 媒体 | FFmpeg、ffprobe、[faster-whisper](https://github.com/SYSTRAN/faster-whisper) 1.2.1 与本地 Turbo 模型 |
| 总结 | 由加载 SKILL.md 的助手完成，脚本只生成分析材料 |

MCP 握手、心跳和工具列表无需启动采集器。首次通过名称和数量校验的读取请求才加载采集器，后续调用复用同一实例。缺少采集器依赖时仍可列出工具，是否连接成功请通过 status 确认。

## 独立部署

使用本分支的完整独立副本，避免和日常下载器共用 Volume 或登录目录。建议 Python 3.12、Node 22、PowerShell 7。以下命令从仓库根目录执行。仅安装所需模块，使用会话级环境变量，示例不会读取现有账号。

~~~powershell
uv sync --frozen --no-install-project
$env:DY_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
$env:DY_HOME = Join-Path $HOME '.douyin-read'
$skill = (Resolve-Path skills/douyin-read).Path
npm ci --prefix $skill --ignore-scripts
~~~

- DY_HOME 必须位于仓库外，默认是用户主目录下的 .douyin-read。使用仅当前用户可访问的本地目录。DY_ACCOUNT 在运行时设置为预期抖音昵称，作为本地防误用检查。勿把值提交到仓库。
- 评论和详情使用本地已授权的下载器配置。DY_SETTINGS 指向仓库外的 settings.json 绝对路径，默认是 DY_HOME 下的 settings.json。脚本只读此配置，底层下载器仍可能在忽略的 Volume 写入数据库或日志。详情需要将上表指定的独立源码放入 DY_HOME/detail，或指定 DY_DETAIL_ROOT 指向含 src 的目录。不要混用两套 src。
- 语音识别使用 DY_ASR_PYTHON 对应的独立 Python，未配置则使用当前解释器。参考环境为 faster-whisper 1.2.1、ctranslate2 4.9.2、numpy 2.4.6。DY_MODEL 指向已备好的 CTranslate2 模型目录。默认 CUDA，可加 --device cpu。ffmpeg 和 ffprobe 须在 PATH 内。不会联网下载模型。
- IM 只使用 DY_HOME/im。首次连接由用户主动运行 node skills/douyin-read/scripts/login.mjs，扫描本地临时二维码。需要额外验证且用户同意时，可在首次运行时加 --manual-verification 并手动打开临时本机地址。不要分享或记录该地址。登录入口要求空目录，已有登录时直接读取，不要覆盖旧会话。
- 收藏 MCP 可选。将独立的 DouyinDataReview 源码放在仓库外，设置 DY_REVIEW_ROOT 指向含 collector 的目录。Node 依赖必须从该目录可解析，例如将源码放在独立父目录的 app 下，在父目录用本技能的 package.json 和 package-lock.json 执行 npm ci --ignore-scripts。不要运行或连接浏览器。仅在主动授权时执行 node skills/douyin-read/scripts/connect-desktop.mjs 连接已登录的抖音桌面客户端。状态单独存入 DY_HOME/review。
- 要接入 MCP，使用 node --no-warnings 加 scripts/mcp.mjs 的绝对路径作为 stdio 服务命令，并向服务传递以上本机环境变量。只暴露 status、favorites、doubao_shares。不要同时启动多个访问同一数据目录的服务。Skill 需引用完整副本中的 skills/douyin-read，不要单独复制 scripts。

## 使用和验证

scripts/relations.py 复用已授权的 douyin-im 会话，仅访问本人主页和关注名单，按需核对好友目录。依赖 1.1.0 的内部客户端接口，升级前需复测。只读列表默认返回统计，--list 仅向本机标准输出提供姓名、备注和关系，不持久化。完整性以分页结束、去重数和主页总数共同判定。好友目录与双向标记分别报告。粉丝仅支持主页总数，不读取通知。

新增查询入口为 scripts/discover.py。它由 Skill 直接调用，不改变原有 MCP 工具清单。公开搜索使用 DouyinDataReview 的 DirectExplorer，只调用 videos 查询。点赞通过同一项目的 liked_videos 读取。两者需要相应的桌面账号连接与视频读取权限。好友和群聊使用独立的 IM 会话，博主作品使用详情环境。可用参数、匹配范围及 --analyze 行为见 [SKILL.md](SKILL.md)。

默认沿用上述环境。复用独立安装时，可在本机设置 DY_IM_STATE（授权目录）、DY_IM_MODULE（douyin-im 包目录）、DY_REVIEW_BRIDGE（禁用浏览器的 local.mjs）与 DY_REVIEW_ROOT。只使用可信的本机模块路径。scripts/sources.local.json 可覆盖这四个环境变量及 DY_ACCOUNT，该文件不提交。不要在其中保存密码或令牌。

从 skills/douyin-read 目录按 [SKILL.md](SKILL.md) 运行。分享材料保存到 DY_HOME/doubao-analysis，评论样本保存到 DY_HOME/reports。分析走正常播放流，不归档原视频。需要持久保存且允许下载的作品仍走已有下载器，本集成不会调度它。

从仓库根目录运行离线测试，无需真实账号。

~~~powershell
& $env:DY_PYTHON -B -X utf8 -m unittest discover -s skills/douyin-read/tests -v
node --test skills/douyin-read/tests/mcp.test.mjs
node --test skills/douyin-read/tests/sources.test.mjs
node --test skills/douyin-read/tests/relations.test.mjs
~~~

不要提交任何登录资料、真实消息、媒体、转写、报告、连接配置或个人路径。只读表示不向抖音发送互动，读取操作仍会产生本地状态。平台变化可能导致授权或接口不可用。楼中楼仅保证保留已校验的样本，不能保证完整展开。
