# 自动化测试

所有测试位于此目录，不读取真实 API key，也不会调用 OpenAI。推荐 Node.js 24 LTS，也支持 Node.js 22.13+ 的 22.x 版本。

## 运行

```sh
npm test                 # 后端 + 前端
npm run test:backend     # HTTP 接口测试
npm run test:frontend    # React 交互测试
npm run test:watch       # 前端监听模式
npm run test:coverage    # 后端测试 + 前端覆盖率报告
npm run build            # 单独验证生产构建
```

安装依赖后即可运行，不需要启动开发服务器或创建 `.env`。后端测试使用操作系统分配的临时 loopback 端口，测试结束后关闭；不会占用开发服务的 3001 / 5173。受限沙箱需要允许监听本地端口。

## 目录

- `backend/storage.test.js`：SQLite 持久化、重复提交、隔离、覆盖保护，以及 HTTPS 来源下的保存 API。
- `backend/app.test.js`：Node 内置 test runner + HTTP 请求，直接测试真实 Express app。
- `frontend/app.test.jsx`：Vitest + React Testing Library + user-event，在 jsdom 中操作真实 React 组件。
- `frontend/setup.js`：清理 DOM、sessionStorage、mock，以及替代 jsdom 不提供的滚动方法。

## 功能覆盖

| 模块 | 检查内容 | Mock 边界 |
| --- | --- | --- |
| 四种场景 | 正确介绍、开场白、scenario ID、独立历史和进度 | 前端 fetch |
| 对话 | 自由输入、Enter 发送、Shift+Enter、输入法、空消息、示例答案、完成和追问 | 前端 fetch |
| 拒答 | 精确拒答文案与问题上下文、Batch 其他问题可答、Sequential 下一题、重复点击禁用 | 前端 fetch / 后端 provider |
| 流程控制 | 跳过、直接生成建议、提前结束、等待期间禁用 | 前端 fetch |
| 失败恢复 | API 错误、网络失败、超时、非 JSON、坏响应、重试不重复消息 | 前端 fetch |
| 会话 | 刷新恢复、待处理消息恢复、损坏状态回退 | 浏览器 sessionStorage |
| 问卷 | 六道必答评分、可选评论、返回保留、下一轮清空、完整四轮 | 不 mock React 状态 |
| 完成页 | 感谢页、JSON 内容、下载触发、重新开始确认和取消 | Blob / URL / 下载点击 |
| 后端 prompt | Batch / Sequential 对应、场景主题、隐藏角色卡答案、历史顺序、模型参数 | 注入假的 OpenAI client |
| 后端限额 | 六题总预算、每轮允许题数、非法模型回复拒绝 | 注入假的 OpenAI client |
| API 校验 | 场景、消息类型、字段长度、消息数量、首尾角色、JSON 和请求体大小 | 无外部服务 |
| API 错误 | 缺 key、401、429、超时、连接错误、不完整输出和错误脱敏 | 注入假的 OpenAI client |
| 本地服务 | health、no-store、未知路由、Origin、禁止访问 `.env` / 服务源码 | 无外部服务 |
| 结果保存 | 写入失败保留问卷、使用同一编号重试、SQLite 重启恢复、重复写入去重、拒绝公开读取 | SQLite 临时文件 / 内存库 |
| 帮助弹窗 | 打开与关闭不改变进度 | 无 |

覆盖率 HTML：`coverage/frontend/index.html`。覆盖率统计当前只针对前端源码，不把后端接口测试结果混算成一个百分比。

## 范围说明

jsdom 测试覆盖交互逻辑，不替代真实浏览器的 CSS 布局、移动端视觉、原生下载或跨浏览器兼容检查。模型回复为可控的结构化结果；测试验证请求和响应处理，不证明真实模型会遵守每条自然语言 prompt。实际 key / billing / 模型访问权限、真实生成质量，以及手动启动时的 `.env` 读取仍需独立联调。

添加新测试时：为每个 OpenAI 路径注入 fake client；前端请求必须 mock `fetch`；不要在测试里读取 `.env` 或导入启动监听的 `server/index.js`。
