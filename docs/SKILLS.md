# 酒店入住协同助手的 Skill 说明

[返回项目首页](../README.md) · [工具白名单与问题路由](../dist/core/agent.mjs) · [房态规则](../dist/core/domain.mjs) · [制度库](../dist/core/policies.mjs)

## 谁在什么情况下调用

酒店入住协同助手是这四项 Skill 的调用方。`runAgent` 和规则模式 `ruleAnswer` 共用问题路由。程序按下列顺序选择第一项匹配的业务查询。

1. 问题包含预订号时，调用 `check_arrival`。未指定房号时尝试使用预订已分配的房间。
2. 问到交班、交接或待办时，调用 `handover` 获取完整清单。
3. 问到应退、逾期或离店时，调用 `handover` 的退房模式。
4. 其他问题调用 `query_rooms`。指定房号时优先按房号查找。

每次问答还会直接调用 `searchPolicy`，在执行记录中标为 `search_policy`。规则模式直接展示事实和制度，AI 模式将结果交给模型生成建议。模型没有写入房态的工具。

## 参数与返回值

下表以 `runTool(name, args, state, today)` 为准。调用程序传入业务状态 `state` 和营业日 `today`（YYYY-MM-DD），用户无需输入这两项。示例均使用初始模拟数据。

| Skill | 参数 args | 返回值与边界 |
| --- | --- | --- |
| `query_rooms` | `{"roomId":"101"}`，可选 `type`、`status`，如 `ready` | 数组，每项含 `id, type, status, note`。101 为在住双床房。无匹配返回空数组。 |
| `check_arrival` | `{"bookingId":"B004","roomId":"102"}` | 返回 `ok, issues, bookingId, roomId, policyIds`。102 待清扫，且尚未人工核验身份。工具固定传入 `identity=false`，即使房间已就绪也不会放行。 |
| `handover` | `{}` 或 `{"scope":"departures","roomId":"101"}` | 默认返回 `departures, arrivals, cleaning, inspection, maintenance`。退房模式仅返回 `departures`，可按 `roomId` 和 `type` 筛选。`overdue` 表示逾期，`arrivalToday` 表示同房今日还有到店。 |
| `search_policy` | `{"query":"入住"}` | 返回最多 3 项，每项含 `id, title, text`。首条为 P01《净房放行与入住》。无匹配返回空数组，空查询默认检索“入住清扫复核”。 |

## 复现一次入住预检

在项目根目录执行以下命令。无需启动模型或配置密钥。

```sh
node --input-type=module <<'JS'
import { initialState } from './dist/core/domain.mjs';
import { runTool, ruleAnswer } from './dist/core/agent.mjs';
const today = '2026-12-31';
const state = initialState(today);
const ask = (name, args) => runTool(name, args, state, today);
console.log(ask('query_rooms', {roomId: '101'}));
console.log(ask('check_arrival', {bookingId: 'B004', roomId: '102'}));
console.log(ask('handover', {scope: 'departures'}).departures.map(d => d.roomId));
console.log(ask('search_policy', {query: '入住'}).map(p => p.id));
console.log(ruleAnswer('B004 能入住 102 吗？', state, today).trace.map(t => t.tool));
JS
```

依次可看到 101 在住、B004 预检未通过、应退房号 101 和 205、制度 P01 至 P03。最后一行显示问答实际调用顺序 `check_arrival → search_policy`。前台可据此解释为什么 102 还不能入住，房态保持不变。

[交班制卡](../workflow/run.py)有独立的调用过程。前台 Agent 根据业务摘要和制度提出建议，主管 Agent 收到相同资料及前台草稿后复核，输出办理顺序提示。主管的文字建议不会触发系统中的客房复核放行操作。
