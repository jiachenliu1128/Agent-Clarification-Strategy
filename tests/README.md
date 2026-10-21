# 自动化测试

测试不读取真实 API 密钥，也不调用模型。建议使用 Node.js 24 LTS；Node.js 22.13 及以上的 22.x 版本也可使用。

## 运行命令

```sh
npm test                 # 后端和前端
npm run test:backend     # HTTP API 与后端工具
npm run test:frontend    # React 交互
npm run test:watch       # 前端监听模式
npm run test:coverage    # 后端测试及前端覆盖率
npm run build            # 生产构建
```

先安装依赖。测试无需启动开发服务器或创建 `.env`。HTTP 测试使用系统分配的临时本机端口，结束后关闭；受限环境需要允许监听本机端口。分享和安装脚本测试不会实际启动外部服务。

## 测试文件

- `backend/app.test.js`：真实 Express HTTP 请求、假模型、Jetstream 与 OpenAI 两种调用方式、逐轮 SQLite 记录和旧库升级。
- `backend/storage.test.js`：最终结果 SQLite、参与者隔离、重复提交、防覆盖及 HTTPS 来源。
- `backend/results-export.test.js`：按参与者 UUID 分组的 JSON 导出。
- `backend/share.test.js`、`backend/share-config.test.js`：分享脚本预检查及固定域名参数。
- `backend/setup.test.js`：Node 版本与已有环境文件保护。
- `frontend/app.test.jsx`：在 jsdom 中通过 React Testing Library 和 user-event 操作真实组件。
- `frontend/setup.js`：清理 DOM、sessionStorage 和模拟对象。

## 覆盖范围

| 范围 | 主要检查 |
| --- | --- |
| 参与者入口 | 同意后进入场景、刷新返回首页、恢复进度 |
| 四个场景 | 自动开场白、正确场景和策略、隔离对话、没有预设角色答案 |
| 对话操作 | 输入与回车、拒答、跳过、直接继续、追问、完成与提前结束 |
| 错误恢复 | API 和网络错误、超时、坏响应、重试不重复消息 |
| 逐轮数据 | 完整聊天、操作标记、结束原因、错误与重试次数、六项评分、旧库记录保留 |
| 最终结果 | 提交失败保留表单、重试幂等、参与者隔离、避免覆盖、按 UUID 导出 |
| 模型约束 | Batch / Sequential 提示词、六题上限、隐藏未披露的信息、输出校验与错误脱敏 |
| 分享与安全 | 服务健康检查、来源限制、隐藏环境文件、分享配置与端口预检查 |
| 界面完成流程 | 四轮反馈、感谢页、JSON 下载、重新开始确认 |

前端覆盖率 HTML 位于 `coverage/frontend/index.html`，不与后端 HTTP 测试合并为一个百分比。

jsdom 验证交互逻辑，不能替代真实浏览器的布局、移动端外观或原生下载检查。假模型回复验证接口处理，不证明真实模型一定遵循自然语言提示词。真实模型权限、额度、回复质量、ngrok 网络和运行环境配置仍需独立联调。
