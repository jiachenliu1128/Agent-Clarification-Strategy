# Clarity：人机对话研究

本项目使用 React + Vite 构建前端、Node.js + Express 构建后端，并用 SQLite 保存研究数据。后端支持 Jetstream 的 OpenAI 兼容 Chat Completions API，也支持 OpenAI Responses API。建议使用 Node.js 24 LTS；Node.js 22.13 及以上的 22.x 版本也可使用。

## 安装与启动

在项目根目录将 `.env.example` 复制为 `.env`。在有权访问 Jetstream 的 CS562 虚拟机上，配置如下：

```dotenv
JETSTREAM_MODEL=gpt-oss-120b
JETSTREAM_BASE_URL=https://llm.jetstream-cloud.org/gpt-oss-120b/v1/
# 可选；默认值为 data/clarity.sqlite
DATABASE_PATH=data/clarity.sqlite
PORT=3001
```

安装依赖并启动开发环境：

```sh
npm install
npm run dev
```

在运行服务的机器上打开 http://127.0.0.1:5173。该命令同时启动前端和后端。修改 `.env` 后需要重启后端；如果 5173 端口已被占用，先停止旧的 Vite 进程。也可以在两个终端分别运行 `npm run dev:server` 和 `npm run dev:client`。

运行生产构建时，先执行 `npm run build`，再执行 `npm start`，然后打开 http://127.0.0.1:3001。`npm run preview` 只预览静态文件，不代理 API 请求；需要完整应用时请使用 `npm start`。如果在本机通过 SSH 端口转发访问虚拟机，应打开转发后的本机地址。

## 研究场景与对话规则

| 顺序 | 类别 | 场景 ID | 内容 | 澄清策略 |
| --- | --- | --- | --- | --- |
| 1 | 旅行 | `paris` | 巴黎首次旅行规划 | Batch：集中提问 |
| 2 | 旅行 | `tokyo` | 东京首次旅行规划 | Sequential：逐步提问 |
| 3 | 财务 | `retirement` | 虚构退休投资账户 | Batch：集中提问 |
| 4 | 财务 | `chicago` | 虚构芝加哥出租房投资 | Sequential：逐步提问 |

Agent 能看到场景主题，但不会预先收到角色卡中的具体答案，必须通过对话向用户了解。两种策略最多提出六个澄清问题；Sequential 每次回复最多提出一个问题，Batch 只集中提出一次问题列表。后端读取 `System_Prompts/Batch.md` 和 `System_Prompts/Sequential.md`；前端不能自行选择系统提示词、策略或模型。

每个问题旁有 `refuse to answer` 按钮。点击后，用户消息显示 `I refuse to answer this question`，并将被拒绝的具体问题作为上下文发送给 Agent。Batch 中拒答一个问题后，其他问题仍可继续回答；用户也可以跳过、要求直接给建议、完成后继续追问，或提前结束并填写反馈。集成提示词在原 Batch 提示词基础上明确了这些界面行为。

模型用响应中的 `finished` 字段表示是否已给出建议；程序不会通过查找问号判断是否结束。网络或 API 失败时，界面会显示错误和重试按钮。重试沿用待处理的用户消息，不会在聊天记录中重复添加该消息；刷新页面后也可重试待处理的对话。如果请求超时发生在模型已处理请求之后，上游仍可能产生用量；此原型不保证上游请求恰好执行一次。

## API

- `GET /api/health`：返回服务状态、是否已配置模型凭据以及模型名称，不返回密钥。
- `POST /api/chat`：提交 `{ sessionId, scenarioId, messages, retry? }`，返回 `{ text, questions, finished }`；保存提交的聊天和模型回复。`retry: true` 会增加重试次数。
- `POST /api/end`：提交 `{ sessionId, scenarioId, messages, endReason }`，返回 `{ saved: true }`；立即保存完整对话和结束原因，即使用户尚未提交反馈也会保存。`endReason` 可为 `completed`（完成）或 `early_end`（提前结束）。
- `POST /api/reflection`：提交 `{ sessionId, scenarioId, messages, ratings, comment, endReason? }`，返回 `{ saved: true }`；以一个数据库事务保存完整对话、六项 1–5 分评分和可选评论。

每条消息包含 `role`（`user` 或 `assistant`）和 `text`。助手消息可包含 `questions` 和 `finished`；用户消息可包含 `refusedQuestion` 以及 `action`。支持的 `action` 为 `opening`（开场）、`answer`（回答）、`refuse`（拒答）、`skip`（跳过）、`proceed`（直接继续）和 `followup`（建议后追问）。

配置 `JETSTREAM_BASE_URL` 和 `JETSTREAM_MODEL` 时，后端通过 OpenAI SDK 的 Chat Completions 接口请求结构化 JSON。未配置这两个变量而配置 `OPENAI_API_KEY` 时，使用 OpenAI Responses API，并设置 `store: false`。模型必须支持相应接口及结构化输出；配置了地址或密钥并不代表当前一定有模型访问权限或可用额度。

## 数据库存储与检查

每个浏览器标签页会生成随机 `sessionId`。后端将用户提交的聊天和助手回复保存在运行后端的机器上，默认数据库文件为 `data/clarity.sqlite`；可通过 `DATABASE_PATH` 修改。在本项目的 CS562 虚拟机上，路径为 `~/cs598/Agent-Clarification-Strategy-main/data/clarity.sqlite`。数据库文件不在 GitHub 上，也不是只保存在用户浏览器中。

数据库有两张表，以 `(session_id, scenario_id)` 标识同一会话中的同一场景：

| 表 | 保存内容 |
| --- | --- |
| `conversations` | `strategy`、`messages_json` 中最新的完整对话及各条消息的操作标记、`end_reason`、`ended_at`、`retry_count`、`error_count`、`last_error_status` 和时间戳 |
| `reflections` | 六项评分组成的 `ratings_json`、可选 `comment` 和提交时间 |

后端在每轮请求后更新完整对话，结束对话时立即记录结束原因，提交反馈时再保存评分。这里保存的是**每个场景最新的完整对话**，不是每一轮各自独立且不可修改的历史记录。模型错误只记录次数及最后一次 HTTP 状态，不保存上游错误正文。数据库升级时会保留已有的对话和反馈；但开始使用数据库之前产生的旧聊天无法自动补录，除非用户之后提交包含该聊天的反馈。

在虚拟机的项目目录中，可以用 Python 查看各场景数量与结束情况：

```sh
cd ~/cs598/Agent-Clarification-Strategy-main
python3 - <<'PY'
import sqlite3

db = sqlite3.connect('data/clarity.sqlite')
print('对话数量：')
for row in db.execute('SELECT scenario_id, end_reason, COUNT(*) FROM conversations GROUP BY scenario_id, end_reason ORDER BY scenario_id'):
    print(row)
print('反馈数量：')
for row in db.execute('SELECT scenario_id, COUNT(*) FROM reflections GROUP BY scenario_id ORDER BY scenario_id'):
    print(row)
db.close()
PY
```

需要检查某次会话时，可查询 `conversations` 的 `messages_json`、`end_reason`、`retry_count` 和 `error_count`，并通过 `(session_id, scenario_id)` 关联 `reflections`。没有 `end_reason` 的记录可能仍在进行中，也可能创建于结束分支记录功能加入之前。请谨慎查看或导出完整对话内容。

浏览器的 `sessionStorage` 用于刷新后恢复当前进度；完成研究后也可以下载 JSON。服务器数据库才是后端保存的研究记录。`.env`、其变体和 `data/` 已被 Git 忽略；`.env.example` 可以提交。密钥不要使用 `VITE_` 前缀。后端只提供 `dist/` 中的静态文件、只监听本机回环地址，并限制请求体和对话长度、校验消息、拒绝无关浏览器来源、清理错误响应；它不会记录密钥或完整对话到日志。

目前这是仅供本机或 SSH 端口转发使用的研究原型，没有参与者登录，也没有由服务器独立维护的聊天历史；浏览器负责提交完整对话和随机会话 ID。正式公开部署或收集真实参与者数据前，需要增加知情同意、身份验证、访问控制、数据保留与删除规则，以及请求频率限制。`store: false` 只是 Responses API 的一个设置，不能据此概括所有模型服务商的数据保留政策。

场景顺序固定，尚未做顺序平衡；反馈题目仍是原型。现在使用真实模型生成回复，旧的模拟会话存储不会加载。界面中的虚构示例答案用于演示，未根据模型动态提出的问题逐条定制。

## 测试

测试位于 `tests/`。覆盖范围、模拟边界和限制见 [tests/README.md](tests/README.md)。

- `npm test`：运行后端 HTTP 集成测试和前端 React 交互测试。
- `npm run test:backend` / `npm run test:frontend`：单独运行对应测试。
- `npm run test:watch`：监听前端测试。
- `npm run test:coverage`：运行后端测试并在 `coverage/frontend/` 生成前端 HTML 覆盖率报告。
- `npm run build`：验证生产构建。

自动化测试不需要 API 密钥，也不会调用真实模型。后端测试使用临时本机端口、内存或临时 SQLite 数据库；前端测试在 jsdom 中模拟 `fetch`。真实模型行为和浏览器视觉布局需要另外检查。

API 参考资料：[Responses 结构化输出](https://developers.openai.com/api/docs/guides/structured-outputs)、[GPT-4.1 mini 模型](https://developers.openai.com/api/docs/models/gpt-4.1-mini)。
