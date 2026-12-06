# LearnFlow 界面原型

面向评审的 10 屏静态原型，覆盖录音列表、详情页四个 Tab、上传与处理中、失败与错误态。
样式对齐 Ant Design v5 浅色主题，画布 1440×900，2 倍导出为 2880×1800。

## 1. 屏幕清单

| 编号 | 场景 | 文件 | 对应需求 |
| --- | --- | --- | --- |
| P01 | 录音列表 · 空状态 | `screens/P01-list-empty.png` | FR-UPL-04、FR-SYS-05 |
| P02 | 录音列表 · 有数据 | `screens/P02-list-data.png` | FR-UPL-04/05、FR-SYS-01 |
| P03 | 上传录音 · 进行中 | `screens/P03-uploading.png` | FR-UPL-01～03、FR-TRN-01 |
| P04 | 录音详情 · 转写中 | `screens/P04-detail-transcribing.png` | FR-TRN-01/03、FR-SYS-01 |
| P05 | 录音详情 · 转写阅读 | `screens/P05-detail-ready.png` | FR-READ-01/02、FR-TRN-03 |
| P06 | 录音详情 · 知识点 | `screens/P06-detail-knowledge.png` | FR-KP-01～03 |
| P07 | 录音详情 · 待办 | `screens/P07-detail-todos.png` | FR-TODO-01～04 |
| P08 | 录音详情 · 复习卡片 | `screens/P08-detail-cards.png` | FR-CARD-01/02/04 |
| P09 | 录音详情 · 处理失败 | `screens/P09-detail-failed.png` | FR-SYS-02/03、FR-TRN-04 |
| P10 | 录音列表 · 加载失败 | `screens/P10-list-error.png` | FR-SYS-05 |

`overview.png` 是十屏拼图，用于整体审阅或放进文档当目录页。

## 2. 设计基线

取值全部写在 `src/tokens.css` 与 `src/components.css`，改一处即全站生效：

- 主色 `#1677ff`，状态色沿用 AntD 语义色（成功 `#52c41a`、失败 `#ff4d4f`）；
- 文字四级 `rgba(0,0,0,.88/.65/.45/.25)`；
- 卡片圆角 8px、控件 6px；
- 版面 1440×900，详情页主栏 1024 + 侧栏 336，1280 宽下不出现横向滚动；
- 字体 Segoe UI + 微软雅黑，Windows 截图不依赖外部字体。

## 3. 再生成

```powershell
# 截图：只重截 src 里有改动的 P*.html
& 'C:\Users\28622\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' scripts\build_prototype_screens.py

# 总览拼图
& 'C:\Users\28622\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe' scripts\build_prototype_overview.py
```

改文案或布局只改 `src/*.html`，不要直接改 PNG。

## 4. 当前取舍

- **未使用墨刀**：墨刀是登录态 SaaS，无对外开放的建稿接口，因此改用 HTML + 无头 Edge 自绘并截图，产出物同样是静态界面图。
- **P05 取 ready 终态**：转写、知识点、待办、卡片均已生成，是信息密度最高的一屏；`transcribed`（结构化尚未完成）中间态未单独出图。
- **不编造未定项**：ASR/LLM 供应商、文件大小与时长上限在 SRS 中仍为待确认（Q1～Q8），原型里一律不写具体值，只写「自动转写」。
- **静态图不含交互**：点击时间戳定位、翻面、勾选等行为只以视觉标注体现，真实交互要到开发阶段实现。