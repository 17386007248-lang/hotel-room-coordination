# 栖云酒店房态与入住协同｜安全测试报告

**审计日期：**2026-12-17
**审计对象：**公开仓库 `main` 的 [`30f4595`](https://github.com/17386007248-lang/hotel-room-coordination/commit/30f4595f66dfa848e2d8b46c1bccf26f240633c5) 提交，包含原演示首页与老师演示版。
**结论：**当前版本可用于模拟数据的课堂演示，不应作为真实酒店生产系统上线。本报告覆盖依赖与仓库配置，不是渗透测试或安全认证。

## 1. 组件清单（SBOM）

按 CycloneDX 1.5 口径整理，除应用本身外，识别 **21 项**组件或外部引用。

| 类别 | 数量 | 说明 |
| --- | ---: | --- |
| 构建和测试 npm 组件 | 3 | Playwright、Playwright Core 及 macOS 可选依赖 fsevents |
| 可选浏览器 AI npm 组件 | 11 | WebLLM 及 npm 解析出的传递依赖 |
| GitHub Actions | 6 | 代码检出、Node 设置、产物上传、Pages 配置及部署等 |
| 模型引用 | 1 | 浏览器可选模型 ID，未核验模型文件摘要 |

公开版本未提交 npm 锁文件，清单中的 npm 依赖树依据审计时重建的锁文件。可选 CDN 运行组件、模型文件及 CI 基础环境没有完成逐字节追溯。

## 2. 软件成分分析（SCA）

| 检查 | 结果 |
| --- | --- |
| 项目 npm 依赖（含开发依赖） | 3 项；npm audit 未检出已知漏洞 |
| WebLLM 对应 npm 依赖 | 11 项；npm audit 未检出已知漏洞 |
| 本地回归测试 | 40 项通过 |

公告扫描不覆盖所有自编代码或第三方二进制。课堂版使用模拟数据和公开演示口令，不能用作生产身份认证。公开页面不适合录入真实住客资料或正式凭证。

## 3. OpenSSF Scorecard

使用 OpenSSF Scorecard **v5.7.0**，本地文件检查的加权分为 **5.6/10**。远程未取得完整成绩，仓库平台检查未折算进本地分。

| 部分检查 | 本地结果 |
| --- | ---: |
| Dangerous-Workflow、Token-Permissions | 均为 10/10 |
| Pinned-Dependencies、Dependency-Update-Tool | 均为 0/10 |
| SAST、Security-Policy | 均为 0/10 |

GitHub 已独立核验 `main` 分支禁止删除、禁止强制推送、修改必须走 PR；当前不强制他人审批。分支保护能降低误操作风险，不能保证系统不被攻击。

## 4. 整改建议

1. **优先检查公开材料的脱敏。** 公开演示和课程提交材料分开；只在必要的私有渠道交付个人资料，公开版只用模拟数据。
2. **让安装和构建可复现。** 提交审阅过的 npm 锁文件，CI 用 `npm ci`；将 Actions 固定到完整提交 SHA，并配置依赖更新和安全公告跟踪。
3. **增加 PR 合并门槛。** 先确认 Core tests 在 PR 上正常运行，再将其设为必需；不要把合并后才执行的 Pages 发布设为前置条件。补充 `SECURITY.md`，再运行完整 Scorecard。
4. **生产化前补齐后台安全。** 独立账号、服务端逐请求授权、数据隔离、审计和备份不可省略。约束外部脚本与模型来源，演示密码不得用于正式环境。

方法参考：[npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/) · [CycloneDX](https://cyclonedx.org/) · [OpenSSF Scorecard 检查说明](https://github.com/ossf/scorecard/blob/main/docs/checks.md)
