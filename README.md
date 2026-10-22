# Clarity：人机对话研究

本项目使用 React + Vite 前端、Node.js + Express 后端和 SQLite 数据库，研究用户对 AI 澄清提问方式的体验。后端支持 Jetstream 的 OpenAI 兼容 Chat Completions API，以及 OpenAI Responses API。建议使用 Node.js 24 LTS；Node.js 22.13 及以上的 22.x 版本也可使用。

## 在电脑上安装与启动

1. 安装 Node.js 24 LTS（包含 npm），下载或克隆项目，在项目目录打开终端。
2. 安装锁定版本的依赖并构建网页：

```sh
npm run setup
```

`setup` 会检查 Node 版本、执行 `npm ci`、在不存在时创建空的 `.env`，然后构建网页。安装需要联网。已有的 `.env` 不会被覆盖；重新安装依赖前请停止开发服务器。

3. 根据所用模型服务配置项目根目录的 `.env`。在有权访问 Jetstream 的 CS562 虚拟机上可使用：

```dotenv
JETSTREAM_MODEL=gpt-oss-120b
JETSTREAM_BASE_URL=https://llm.jetstream-cloud.org/gpt-oss-120b/v1/
JETSTREAM_REASONING_EFFORT=low
# 可选；逐轮聊天数据库默认在 data/clarity.sqlite
DATABASE_PATH=data/clarity.sqlite
PORT=3001
```

另一种方式是移除两个 `JETSTREAM_` 变量，配置 `OPENAI_API_KEY`；可选的 `OPENAI_MODEL` 默认为 `gpt-4.1-mini`。请勿把真实密钥提交到 Git。没有可用模型凭据时，仍可检查网页和反馈保存，但无法获得 AI 回复。

4. 启动开发环境：

```sh
npm run dev
```

在运行服务的机器上打开 http://127.0.0.1:5173。也可以在两个终端分别运行 `npm run dev:server` 和 `npm run dev:client`。使用生产构建时，运行 `npm run build`、`npm start`，并打开 http://127.0.0.1:3001。`npm run preview` 只预览静态文件，不代理 API。修改 `.env` 后需要重启后端；端口被占用时先停止旧进程。通过 SSH 端口转发访问虚拟机时，应打开转发后的本机地址。

## 研究流程

| 顺序 | 类别 | 场景 ID | 内容 | 澄清策略 |
| --- | --- | --- | --- | --- |
| 1 | 旅行 | `paris` | 巴黎旅行规划 | Batch：集中提问 |
| 2 | 旅行 | `tokyo` | 东京旅行规划 | Sequential：逐步提问 |
| 3 | 财务 | `retirement` | 虚构退休投资账户 | Batch：集中提问 |
| 4 | 财务 | `chicago` | 虚构芝加哥出租房投资 | Sequential：逐步提问 |

参与者先看到研究说明并点击 **I agree — continue**，再进入四个场景。每次刷新都会先返回说明首页；再次点击同意后恢复当前场景、聊天或反馈。场景只给出目标，没有预设预算、时长、偏好或财务情况；用户应自行给出虚构回答，避免输入真实身份或财务信息。界面采用单列布局，并显示当前场景进度。

Agent 只收到场景主题和对话中披露的信息。后端读取 `System_Prompts/Batch.md` 与 `System_Prompts/Sequential.md`，前端不能指定系统提示词、策略或模型。两种策略最多提出六个澄清问题；Sequential 每轮最多一个问题，Batch 只集中提出一次列表。每个问题都有 **refuse to answer** 按钮，拒答会把具体问题作为上下文发给 Agent。用户也可以跳过、要求直接给建议、建议后继续追问，或提前结束并填写反馈。

`server/clarification.js` 在代码层面复核对话历史和模型回复：限制六题、Sequential 每轮一题、Batch 仅一轮，检查拒答对应的问题，并将新问题与历史问题及同轮问题比较。比较前会统一大小写、空白、标点和列表编号；不同措辞但语义相同的问题仍可能漏过。Batch 中只拒绝部分问题时，后端直接返回等待其余回答的确认，不再调用模型；要求直接继续、题数用尽或 Batch 已收回答时，模型回复必须结束提问。不合规的模型回复会作为可重试错误返回。

模型响应中的 `finished` 字段表示是否给出建议。请求失败时，界面显示错误并允许重试；重试沿用待处理消息，不在对话中重复添加。上游模型可能已处理一个后来超时的请求，因此原型不保证上游恰好执行一次。

## 后端 API

- `GET /api/health`：返回服务状态、是否配置模型凭据及模型名称，不返回密钥。
- `POST /api/chat`：提交 `{ sessionId, scenarioId, messages, retry? }`，返回 `{ text, questions, finished }`；保存提交的完整对话和模型回复。重试时传 `retry: true`。
- `POST /api/chat/stream`：提交相同请求，按行返回 JSON 事件：`start`、每五秒一次的 `waiting`、多段 `delta`（仅回复正文）、`done`（完整且已校验的回复）或 `error`。网页在模型尚未发送正文时显示等待秒数，随后逐段显示正文；问题列表会在完整回复通过校验后显示。部分文字只在当前页面临时显示，只有完整回复才保存为 assistant 消息。若传输中断，点击 **Retry response**，不会重复添加用户消息。
- `POST /api/end`：提交 `{ sessionId, scenarioId, messages, endReason }`，返回 `{ saved: true }`；立即保存完整对话及 `completed`（完成）或 `early_end`（提前结束），无需等待反馈提交。
- `POST /api/reflection`：提交 `{ sessionId, scenarioId, messages, ratings, comment, endReason? }`，返回 `{ saved: true }`；保存完整对话、六项 1–5 分评分和可选评论。
- `POST /api/results`：提交 `{ participantId, result }`；保存供研究者导出的最终场景结果。重复提交完全相同的结果是幂等操作；同一参与者同一场景若提交不同结果，返回 409，不覆盖旧数据。

每条消息包含 `role`（`user` 或 `assistant`）和 `text`。助手消息可包含 `questions`、`finished`；用户消息可包含 `refusedQuestion` 和 `action`。支持的操作标记为 `opening`、`answer`、`refuse`、`skip`、`proceed`、`followup`。

配置 Jetstream 两个变量时，后端调用 OpenAI 兼容 Chat Completions 接口；否则在配置 `OPENAI_API_KEY` 时使用 OpenAI Responses API（`store: false`）。Jetstream 可选 `JETSTREAM_REASONING_EFFORT=low|medium|high`；不设时由服务端默认使用 medium。low 通常减少推理量，但可能影响回复质量；研究期间变更此值应记录日期，以便分析实验结果。两种提供方都要求模型支持相应接口和结构化 JSON 输出。SDK 上游超时为 120 秒，且不自动重试；`waiting` 只表明连接仍在，不能让模型在开始生成正文前提供真实回复内容。配置地址或密钥不代表必然有访问权限或可用额度。

## 数据保存与导出

每个浏览器标签页生成随机参与者 UUID，同一个 ID 用于四个场景的逐轮对话和最终结果。浏览器的 `sessionStorage` 保存刷新恢复所需的进度。后端使用**两套本地 SQLite 数据**，都位于运行后端的电脑上，不会自动同步到其他电脑或 GitHub：

| 文件与表 | 内容 |
| --- | --- |
| `data/clarity.sqlite`：`conversations`、`reflections` | 每个场景最新的完整对话、操作标记、完成或提前结束、重试与错误次数，以及六项评分和评论；可用 `DATABASE_PATH` 改变此文件路径 |
| `data/study.sqlite`：`results` | 每位参与者每个已提交场景的一条结果，供研究者导出；结果内容含对话、策略、评分和评论 |

前端在每轮聊天后更新第一套数据，结束聊天时保存结束原因；提交反馈时会请求两套数据库，**两次保存都确认成功后**才进入下一场景。两套保存不是跨数据库的单一事务：如果第二次保存失败，页面会保留反馈表单供重试。第一套数据库保存的是每个场景的最新完整对话，而不是每轮各自不可修改的版本；模型错误只记录次数及最后一次状态，不保存上游错误正文。旧版 `clarity.sqlite` 会增加必要字段而保留原有记录。

研究者导出已提交结果：

```sh
npm run export
```

命令读取 `data/study.sqlite`，生成 `exports/results-<timestamp>.json`，包含未完成全部四轮的参与者。四个不同场景都已提交才算完成研究。`npm run export` **不包含**仅保存在 `data/clarity.sqlite` 中、尚未提交的对话。参与者完成后也可以下载同样按 UUID 分组的 JSON；研究者导出含数据库提交时间，浏览器下载不含该时间。例如：

```json
{
  "participant-uuid": {
    "results": {
      "paris": { "condition": "batch", "messages": [], "ratings": {}, "comment": "", "submitted_at": "..." },
      "tokyo": { "condition": "sequential", "messages": [], "ratings": {}, "comment": "", "submitted_at": "..." }
    }
  }
}
```

在后端机器的项目目录查看逐轮数据量：

```sh
python3 - <<'PY'
import sqlite3
db = sqlite3.connect('data/clarity.sqlite')
for row in db.execute('SELECT scenario_id, end_reason, COUNT(*) FROM conversations GROUP BY scenario_id, end_reason ORDER BY scenario_id'):
    print(row)
db.close()
PY
```

数据库使用本地文件并已被 Git 忽略。备份运行中的 SQLite 数据时，应先停止应用或使用 SQLite 备份工具；`data/study.sqlite` 使用 WAL 模式。保管好数据库和导出文件。后端没有公开读取参与者结果的 API。

## 通过 ngrok 分享测试链接

在分享链接的电脑上安装并登录 ngrok，配置该账号的 authtoken，再运行：

```sh
npm run share
```

如需固定网址，将**自己账号中分配的域名**填入 `.env`；不要使用别人的密钥或域名：

```dotenv
NGROK_URL=https://hurdle-plentiful-sample.ngrok-free.dev
```

域名以 ngrok 账号后台实际显示为准，不能自行猜测；如果域名被拒绝，启动会报错，不会悄悄切换地址。未设置 `NGROK_URL` 时使用 ngrok 默认网址。固定网址也不意味着本机服务关闭后网页仍可访问。

`npm run share` 会检查端口、构建前端、启动 ngrok、取得 HTTPS 地址，并用正确的 `PUBLIC_ORIGIN` 启动本地 Node 服务；网页和 API 共用 3002 端口（可通过 `SHARE_PORT` 修改）。无需同时运行 `npm run dev`。终端会在服务就绪后显示链接；该就绪检查不调用模型。收集期间请保持电脑、终端和网络在线并防止休眠；按一次 **Ctrl+C** 停止。修改代码或 `.env` 后重新启动；网址变化时需重新发给参与者。ngrok 的本地请求检查已关闭，浏览器仍可能显示 ngrok 的访问提示页。

这是公开试用链接：知道网址的人可能提交虚构数据或消耗 API 额度。进程内限制为每天 UTC 时间最多 2,000 次聊天请求和最多 6 个并发请求；重启会重置计数，不能替代模型账户限额或参与者身份验证。

### CS562 虚拟机上的固定地址服务

`deploy/cs598-study.service` 在 VM 的 `127.0.0.1:3003` 运行后端，`deploy/cs598-ngrok.service` 将本组账号的 `https://hurdle-plentiful-sample.ngrok-free.dev` 转发到该端口。服务模板为演示设置 `JETSTREAM_REASONING_EFFORT=low`；该环境变量会优先于 `.env` 中的同名项。两份服务文件使用这台 VM 当前的绝对路径；如果移动项目或再次更换域名，需要修改后重新复制到 VM，并执行 `systemctl --user daemon-reload`。`dist/` 需在更新前端后重新构建。服务仍使用项目 `.env` 中的 Jetstream 地址和模型，以及项目 `data/` 下的 SQLite 数据库。

研究配置记录：CS562 演示服务于 **2026-10-21 20:15:33 UTC** 开始使用 low 推理强度及等待心跳。比较参与者结果时，请区分此次部署之前与之后的会话。

将服务文件复制到 `~/.config/systemd/user/` 后执行 `systemctl --user daemon-reload`。管理员执行 `sudo loginctl enable-linger exouser` 后，`systemctl --user enable --now cs598-study.service` 可使后端在 VM 重启后自动启动。持有该域名的组员可在 VM 终端输入下列命令配置 token，输入时不会显示字符，也不会把 token 本身写入 shell 历史：

```sh
read -rsp 'ngrok authtoken: ' NGROK_TOKEN; echo
/home/exouser/cs598/.tools/ngrok config add-authtoken "$NGROK_TOKEN"
unset NGROK_TOKEN
```

确认 `curl http://127.0.0.1:3003/api/health` 显示 `configured: true` 后，执行：

```sh
systemctl --user enable --now cs598-ngrok.service
systemctl --user status cs598-study.service cs598-ngrok.service --no-pager
curl https://hurdle-plentiful-sample.ngrok-free.dev/api/health
```

外部检查还应确认模型为 `gpt-oss-120b`，再打开网页走一遍虚构的测试对话。不要把 authtoken 写入仓库、服务文件或聊天。当前的 Cloudflare 临时链接可在切换完成前继续使用；固定域名只有在 VM、Node 服务和 ngrok 服务均运行时才可访问。

## 范围与隐私

`.env`、数据库、导出文件已被 Git 忽略；`.env.example` 可安全提交。不要用 `VITE_` 前缀保存密钥。后端只提供 `dist/` 中的静态资源、只监听本机回环地址，并限制请求大小与对话长度、校验消息、拒绝无关浏览器来源、清理错误响应；不在日志记录密钥或完整对话。聊天消息会发送到所配置的 AI 服务以获得回复；问卷评分保存在本地数据库。

目前仍是研究原型：没有参与者登录，完整对话由浏览器提交，结果不是服务器独立验证的研究证据。公开收集真实数据前，需要评估知情同意、身份验证、访问控制、数据保留与删除规则等。`store: false` 仅是 Responses API 的设置，不代表所有服务商的数据保留政策。场景顺序固定，尚未做顺序平衡；问卷也是原型。界面没有预设角色卡答案或示例回答。

## 测试

测试位于 `tests/`，详见 [tests/README.md](tests/README.md)。

- `npm test`：后端 HTTP 与工具测试、前端 React 交互测试。
- `npm run test:backend` / `npm run test:frontend`：分别运行。
- `npm run test:watch`：监听前端测试。
- `npm run test:coverage`：运行后端测试并生成前端覆盖率报告。
- `npm run build`：验证生产构建。

自动化测试无需真实 API 密钥，也不会调用模型。后端测试使用临时本机端口和 SQLite；前端使用 jsdom 模拟 `fetch`。真实模型输出、ngrok 网络、浏览器布局和最终研究效果仍需单独验证。

在已配置 Jetstream 的虚拟机中运行 `node scripts/verify-chat-stream.js`，可用虚构东京请求检查完整流式接口；脚本使用内存数据库，不会添加研究参与者记录。输出包括首段正文延迟和等待事件数。此命令会实际调用模型，计时受服务端负载影响。

API 参考：[Responses 结构化输出](https://developers.openai.com/api/docs/guides/structured-outputs)、[GPT-4.1 mini 模型](https://developers.openai.com/api/docs/models/gpt-4.1-mini)。
