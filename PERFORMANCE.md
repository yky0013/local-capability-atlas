# 性能验证

在 Windows 11 x64（16 个逻辑处理器）、Python 3.14.0、SQLite 3.50.4、Go 1.27.5 上，以改动前的提交 `57d9b7c` 为基线。比较脚本从 Git 读取旧实现，使用同一台机器与同一批输入，交替执行两个版本。各项先预热一轮。原始样本、工具链版本和本机读取器的 SHA-256 可在测量记录中核对。[测量记录](verification/performance_reference.json) · [对照脚本](verification/performance_benchmark.py)

## 本机环境采集

| 操作 | 旧版中位数 | 新版中位数 | 加速比 |
|---|---:|---:|---:|
| 完整 CLI/API 目录采集 | 698.2 ms | 403.2 ms | 1.73 倍 |
| 其中的运行环境扫描阶段 | 527.4 ms | 212.0 ms | 2.49 倍 |

以上两行分别独立计时，各取 9 轮中位数。完整采集包括启动 Go 子进程和传回结果，网页构建与其他助手任务独立于这项测量。新版强制使用 Python 兼容路径时，完整采集的中位数为 637.6 ms。

11 个 Python 包目录（包含采集器自身的环境）中有 402 份包元数据。Go 并发读取了 401 份标准头，Python 处理了 1 份其他格式。Python 继续负责模块存在性、条目标识和来源判定。每轮都逐字段对比了 477 个 CLI 和 910 个 API 条目，独立生成的采集时间除外。正式更新助手在发布时报告 Go 已生效，该次环境采集与快照写出共 459.2 ms。

开发期间首次运行一个新构建的 Go 程序时，观察到一次 12.5 秒的整轮采集，原因不确定。上表反映重复使用时的表现。正式助手从固定安装路径启动读取器，构建脚本也会从最终路径进行启动验证。

## 本地知识库

以下使用由脚本生成的 12,000 篇中英混合资料，源 SQLite 文件为 46.99 MiB。计时包含打开本地索引、查询命中总数，以及返回按原顺序排列的第一页。中文和英文的少见词均命中 124 篇，高频词命中全部资料。每轮比较总数、文档身份、顺序、标题、来源、位置和摘要。

| 操作 | 旧版中位数 | 新版中位数 | 加速比 |
|---|---:|---:|---:|
| 中文少见词 `稀有工况` | 184.2 ms | 7.6 ms | 24.08 倍 |
| 英文少见词 `hmf-RATE-7` | 180.0 ms | 8.1 ms | 22.31 倍 |
| 无命中 | 173.7 ms | 2.1 ms | 81.22 倍 |
| 中文两字高频词 `流速` | 118.4 ms | 45.0 ms | 2.63 倍 |
| 中文四字高频词 `沿程记录` | 116.5 ms | 48.0 ms | 2.43 倍 |
| 空查询浏览 | 6.7 ms | 4.1 ms | 1.63 倍 |
| 重新索引未变化的资料 | 754.8 ms | 266.6 ms | 2.83 倍 |

查询用 9 轮中位数，重新索引用 4 轮中位数。首次建库各测一次，耗时从 0.87 秒增至 2.11 秒。本地索引文件从 48.87 MiB 增至 53.62 MiB，增加约 9.7%。个人库的文本长度、重复程度和命中率会影响实际收益。

长查询借助 SQLite 的 C 语言 FTS5 引擎，挑取稀少的连续三字符片段寻找候选记录，再核对原始字段。短词和高频片段走精确扫描。中文短词避免了多余的 ASCII 转小写拷贝。资料刷新只维护变更的记录。首次打开旧库的较长查询或写操作会按需回填派生索引，目录概览和单篇阅读可独立使用。运行时会探测所需的 tokenizer 与删除支持，缺少支持时使用兼容查询。[SQLite FTS5 trigram](https://www.sqlite.org/fts5.html#the_trigram_tokenizer) · [SQLite 字符串函数](https://www.sqlite.org/lang_corefunc.html)

## 怎样复现

安装 Go 1.21 或以上版本后，可在项目根目录构建并复测。

```powershell
python native/build.py
python verification/native_performance_test.py
python verification/performance_benchmark.py --rounds 9 --notes 12000 --output updates/performance-local.json
```

Go 位于单独目录时可向构建脚本传入 `--go <go.exe 的路径>`。项目仅使用 Go 标准库。构建后的文件在 `native/bin/<系统>-<架构>/`，日常运行使用本机可执行文件。仓库提供源码和构建脚本。基线提交需要能从本机 Git 历史读取。

`--only catalog` 使用本机实际运行环境。`--only knowledge` 使用临时合成数据库。以上数据衡量整条应用路径。本次选择 Go 是为了通过独立进程集成并发扫描，知识库重用了现有 SQLite C 引擎。Windows 上的 Rust MSVC 构建也需要适用的链接器和系统库。[Go 构建文档](https://pkg.go.dev/cmd/go#hdr-Compile_packages_and_dependencies) · [Rust Windows MSVC 工具链](https://rust-lang.github.io/rustup/installation/windows-msvc.html)
