# LearnFlow 需求分析交付物

本目录是 LearnFlow MVP 的结构化分析、数据建模与需求规格说明。内容依据仓库根目录的 `AGENTS.md`，并将尚未确定的技术选型（ORM、ASR/LLM 供应商、鉴权、部署）统一列为待确认事项，未在文档中替项目拍板。

## 1. 交付物

| 文件 | 内容 | 适合谁看 |
| --- | --- | --- |
| [01-数据流图.md](01-数据流图.md) | 建模方法、上下文图、0 层图、过程 2/3 分解、数据字典、过程规格、状态模型、平衡性检查 | 产品、后端、测试 |
| [02-ER图.md](02-ER图.md) | ER 图、实体与联系、关系模式、完整性约束、索引、SQLite→MySQL 约定、数据生命周期 | 后端、数据库、评审 |
| [03-软件需求规格说明书.md](03-软件需求规格说明书.md) | 完整 SRS：范围、角色、结构化分析摘要、37 条功能需求、接口、非功能、验收、风险、待确认 | 全项目组 |
| [LearnFlow-软件需求规格说明书.docx](LearnFlow-软件需求规格说明书.docx) | 排版后的 Word 版 SRS（封面、修订记录、目录、图表、页脚页码） | 评审、归档 |
| [LearnFlow-软件需求规格说明书.pdf](LearnFlow-软件需求规格说明书.pdf) | 32 页 PDF 版，便于直接分发 | 评审、打印 |
| `diagrams/dfd-context.png` / `.svg` | 上下文数据流图 | 汇报、设计 |
| `diagrams/dfd-level1.png` / `.svg` | 0 层数据流图 | 汇报、设计 |
| `diagrams/dfd-level2-transcribe.png` / `.svg` | 过程 2 转写编排分解 | 后端、测试 |
| `diagrams/dfd-level2-structure.png` / `.svg` | 过程 3 结构化抽取分解 | 后端、测试 |
| `diagrams/er-overview.png` / `.mmd` | 概念 ER 图及 Mermaid 源 | 后端、数据库 |
| `diagrams/state-recording.png` / `.mmd` | 录音处理状态机及 Mermaid 源 | 后端、前端、测试 |

## 2. 核心建模结论

- **系统边界**：一个学生用户；ASR、LLM 是仅有的两个外部系统；浏览器不直接持有供应商密钥。
- **主链路**：上传音频 → 落盘建档 → 异步转写 → LLM 结构化抽取 → 入库 → 展示/编辑/勾选/复习。
- **四个 0 层过程**：P1 上传与建档、P2 转写编排、P3 结构化抽取、P4 学习内容管理。
- **六个数据存储**：D1 录音记录、D2 音频文件、D3 转写与分段、D4 知识点、D5 待办、D6 复习卡片。
- **状态机**：`uploaded → transcribing → transcribed → structuring → ready`，任一处理阶段可进入 `failed`；失败按阶段重试。
- **数据模型**：Recording 为聚合根；Transcript 1:0..1、Segment 1:N；KnowledgePoint/Todo/Flashcard 均属于一条录音；来源分段/来源知识点可空。
- **一致性底线**：外部服务失败不得破坏已上传音频与已有转写；LLM 输出不直接落库；结构化结果与状态同事务提交。

## 3. 图表源与再生成

### 3.1 数据流图

- 生成脚本：`../../scripts/build_requirements_diagrams.py`
- 技术：Python + 手写 SVG 布局，Chrome/Edge headless 截图，Pillow 裁边
- 输出：`diagrams/*.svg`、`diagrams/*.png`
- 依赖：Python 3、Pillow、Chrome 或 Edge

```powershell
# 在仓库根目录执行
& 'C:\Users\28622\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' scripts\build_requirements_diagrams.py
```

> 脚本默认查找 Chrome/Edge；Mermaid 运行时会按需从 jsDelivr 下载到 `assets/`，下载后可离线复用。

### 3.2 SRS 文档

- 生成脚本：`../../scripts/build_srs_docx.py`
- 唯一内容源：`03-软件需求规格说明书.md`
- 输出：`LearnFlow-软件需求规格说明书.docx`
- PDF：使用 DSH 的 `office_convert` 从 DOCX 转换
- 依赖：Python 3、python-docx、Pillow

```powershell
& 'C:\Users\28622\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' scripts\build_srs_docx.py
```

修改内容时只改 Markdown，再重新生成 DOCX；不要直接改 DOCX，否则下次生成会覆盖。

## 4. 评审建议顺序

1. 先看 SRS 第 1～2 章，确认范围、角色、MVP 边界。
2. 看第 3 章图 3-1～3-5，确认数据流与状态机是否符合业务直觉。
3. 看第 4 章 FR 表，逐条确认优先级与验收要点。
4. 看第 5 章接口与第 6 章非功能，确认技术约束。
5. 看第 9～10 章风险与待确认，先把 Q1～Q8 拍板，再进入开发。

## 5. 当前验证状态

- DOCX 已用 python-docx 重新打开，检查 6 张图、37 张表、62 个标题、页脚页码字段；
- PDF 已生成 32 页并抽查封面、目录、图表页、需求表、验收表、附录；
- 图表已生成 PNG 与 SVG，PNG 已裁边；
- 未验证项：Word 客户端中的实际分页/页码刷新、不同打印机字体替换、手机端浏览。
- Word 打开后如页码未刷新，按 `Ctrl+A` → `F9` 更新域；PDF 已固化页码。
- 已知排版提示：宽幅 DFD 在 A4 纸面上文字较小，电子版可放大；高分辨率 PNG/SVG 已单独提供。

## 6. 待确认事项（摘要）

完整列表见 SRS 第 10 章。进入开发前至少需要确认：

1. ORM 选型；
2. ASR 供应商、计费、单文件上限与数据留存；
3. LLM 供应商、上下文窗口与 JSON 模式；
4. 鉴权方案与部署环境（公网前必须完成）；
5. 转写逐字校对是否进入 MVP；
6. 复习是否需要间隔重复；
7. 音频格式/时长上限；
8. 是否需要课程/标签维度。