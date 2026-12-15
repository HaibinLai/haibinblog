---
title: AI 能把一个大型分布式库建模到多深？以 Parsl 的 TLA+ 审计为例
slug: ai-tla-parsl-audit
description: 对TLA+等形式化验证语言在分布式系统上的探索
publishedAt: 2026-11-29
category: Research
tags:
  - TLA+
  - Parsl
  - Formal Methods
  - Distributed Systems
  - AI
language: zh-CN
draft: false
featuredBannerImage: images/parsl-tla/cover.png
showCitation: true
cardImage: https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-11/ai-tla-parsl-audit.webp
categories: []
publisherRevision: 5b3540af-244c-4f19-a3db-0eecc705050b
---

> 本文基于 [`tla-plus-parsl`](https://github.com/HaibinLai/tla-plus-parsl) 仓库的 `4424eb0` 版本。文中的 BUG 编号是项目内部的审计记录，不代表 Parsl 上游已经确认或修复相应问题。

## 摘要

Parsl 把一批任务从待发队列取出来，准备发给 worker。就在这时，ZeroMQ 发送报错了。任务已经出队，负责接收任务的 manager 那边也没有这批任务的记录。那么，接下来谁负责把任务捞回来？

我用 AI 辅助读 Parsl 源码，把这类问题写成可以用 TLC 检查的 TLA+ 模型，再用 Python 小测试核对源码到底怎么走。这篇文章从上面这次发送失败讲起，也会解释一个建模时反复遇到的选择：为了回答眼前的问题，源码里的哪些步骤必须留在模型里？

## 1. 为什么从源码里的执行顺序查起

2015 年，AWS 工程师在经验报告里写过一个 DynamoDB 的例子：要让那个算法出错，最短的反例也要走 35 个高层步骤[7]。测试单个函数时，即使每个函数都按预期运行，测试也未必能排出这 35 步。TLA+ 从动作时序逻辑出发，把这些步骤写成可以检查的规范。它的教材和早期并发示例讲的就是这类问题[1,2,30]。

TLC 可以逐个探索有限模型里的状态[3]。Apalache 则把检查问题交给 SMT 求解器，相关研究也在改进这条路线的性能[8–10]。最近，AI 开始参与写规范。TLA+ Foundation 的 2025 年挑战展示了 Specula，它从代码生成规范，再用控制流分析和运行轨迹核对结果。基金会也要求用 TLA+ 工具检查生成的规范和不变量[22,23]。

AI 可以先翻一遍调用链，帮我找出值得试的执行顺序。拿 HTEX 来说，如果我把分发写成一个“提交任务”的动作，TLC 就无从检查出队之后、发送之前那一刻发生了什么。照搬 Python 对象、线程和每个后端又会让状态空间迅速膨胀。接下来就用这个例子看看哪些步骤值得留下。

## 2. 先认一下 TLA+ 和 Parsl

TLA+ 把系统写成一串状态变化。像 `Init /\ [][Next]_vars` 这样的规范，要求起点满足 `Init`，之后每一步都按 `Next` 更新状态，或者让状态保持原样。给 TLC 一个有限实例，就可以请它找一条违反性质的轨迹，例如让任务失去所有权的那几步[3]。有些场合也会用 PlusCal 写成接近伪代码的样子，再翻译成 TLA+[4]，或用 TLAPS 写机器可检查的证明[5,6]。本项目的主要烟雾回归用 `-simulate` 抽查轨迹。我在第 5 节会另外讲一次真正搜完整个有限状态图的实验。 [回归脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/tlc_foundational_smoke.sh)

在 Parsl 里，调用一个用 App 包起来的 Python 函数，会立即拿到一个 Future，可以用它等待结果。DataFlowKernel（DFK）等依赖准备好，再把任务交给 executor。executor 可以用本地线程，也可以把任务送到远端资源上[11–14]。如果有文件依赖，Parsl 另有数据暂存的流程[15]。

这里关注的是 HighThroughputExecutor（HTEX）。它通过 provider 申请节点，等 worker 连回来，再经由 manager 分发任务、收回结果。下图按 2019 年 Parsl 论文的 Figure 1 和官方执行概览重画[11,12]，特意标出了待发队列和 manager 之间出问题的位置。

![Parsl 执行路径：DFK、待发队列、Interchange、Manager/Worker 和结果接收；红色标出出队后发送前的窗口](https://www.haibinlaiblog.top/images/parsl-tla/parsl-audit-architecture.svg)

图 1：Parsl 执行路径与本文的主案例。结构依据 Parsl 原论文及官方文档绘制；虚线标注的是模型需要保留的失败窗口。

## 3. 一条可疑路径怎么写进模型

我先从通信查起：HTEX 怎样发送任务、结果、命令、确认消息（ACK）和心跳，在哪里序列化消息。接着再看重试、取消、回调和关闭，追踪这些动作碰在一起时，任务最后会成功、失败，还是一直等下去。[建模目标](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/modeling-goal.md)

比如任务 A 超时重试，调用方手上还是同一个 Future。模型却要记清楚，返回结果的是第一次尝试 `(A,0)`，还是第二次尝试 `(A,1)`。不记这个编号，第一次尝试晚到的结果就可能盖掉第二次的终态。[核心模型说明](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/overview.md)分别记录逻辑任务、每次运行尝试、消息、Future 和监控状态。[跨层模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslPipelineTimed.tla)把两个有依赖的任务放在一起，再加上 deadline、manager 心跳、迟到结果和监控状态，用来检查这些层怎么配合。模型用有限事件表示任务图和时间。辅助变量与精化映射能更正式地描述模型和实现的关系[29]，项目在这里靠源码和探针核对对应关系。

我通常先找源码里一个会失败的动作，画清楚它执行到一半时谁手上还有任务，再写下要检查的性质。**Current** 按所审计的代码顺序走。找出反例后，我用 **Fixed** 表示一种候选处理方式，再让 TLC 检查。最后，用一个小 Python 测试核对实现边界，把源码、模型、探针和结论一起记下来。[bug ledger](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md) · [新增发现准入条件](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/modeling-goal.md)

这其中最花时间的，是查清代码走到异常出口之后会发生什么。以任务出队为例，我得沿着调用链找，看看后面有没有代码把它塞回队列、通知 Future，或者交给别的对象。测试替身也得留住真正的操作顺序，否则它测到的可能是测试自己造出来的问题。模型里写 `NoTaskLoss` 时，同样要能指出哪个真实动作会让用户的任务失去下落。

要查发送失败，我就把出队和发送成功分开。跟踪旧结果时，尝试编号 `(task, attempt)` 才是重点。到了 `join_app`，我需要记下 Future 的回调可能当场抛异常。用户函数具体算了什么、Python 对象里还有哪些字段、系统怎样调度线程，通常可以先折成有限事件。按待检性质挑细节，也正是多粒度建模研究讨论的取舍[17]。

| 要回答的问题 | 模型必须留下 | 可以折叠的细节 | 代表性模型 |
| --- | --- | --- | --- |
| 发送失败会丢任务吗？ | 出队、发送、所有权交接 | 消息的真实字节 | [`ParslHtexTaskDispatchSendFailure`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexTaskDispatchSendFailure.tla) |
| 重试后能接受旧结果吗？ | 逻辑任务与 `(task, retryIndex)` | 用户函数的内部计算 | [`ParslTimeoutRetryStaleResult`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslTimeoutRetryStaleResult.tla) |
| 取消的内层 Future 会悬挂外层吗？ | 回调、异常、外层终态 | 任意 Python 对象图 | [`ParslJoinSingleCancellation`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/dataflow/ParslJoinSingleCancellation.tla) |

### 3.1 别人怎么核对模型和实现

Mocket 会把模型检查得到的轨迹拿去生成分布式系统测试[16]。轨迹验证和 TraceLink 从实际运行记录出发，检查规范能不能接受这些行为[18,19]。这里的 Python 探针只核对一个异常发生前后的几个动作。另有工作关注规范要写多细[17]、怎样一起查多组配置[20]，以及怎样用状态图和摘要帮人读反例[21]。

Specula 和 TLA+ Foundation 的挑战都在研究怎样从代码得到规范[22,23]。自然语言到 TLA+ 的实证评估和 TLA+-Bench 则会检查生成出来的模型实际怎么运行[24,25]。TLA-Prover 把验证反馈交回生成模型，TLAPS-Bench 进一步要求生成可由机器检查的证明[26,27]。ALIAS 还发现，题目叫什么、答案怎么打分，都会影响比较结果[28]。想知道 AI 能独立发现多少问题，需要做这样的对照。本文先把几个已经追到源码的案例讲清楚。

## 4. 跟着反例回到源码

### 4.1 BUG-335：发不出去的任务去了哪

`Interchange.process_tasks_to_send` 给 manager 发任务时，要先用 `get_tasks(real_capacity)` 从队列取任务，再调用 `manager_sock.send_multipart(...)`。只有发送成功后，代码才会把任务 ID 记到 manager 名下。如果发送抛异常，待发队列里就已经找不到这批任务了，manager 的任务表里也没有这批任务。[研究任务清单指定的 Parsl 源码修订](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/interchange.py#L549-L568)

把同一个文件里的两小段放在一起，就能看清这个顺序。下面的注释是我加的。[`get_tasks`](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/interchange.py#L203-L211) · [`process_tasks_to_send`](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/interchange.py#L561-L568)

```python
# get_tasks: 从待发队列取走任务
*_, task = self.pending_task_queue.pop()
tasks.append(task)

# process_tasks_to_send: 先取，再发，最后登记给 manager
tasks = self.get_tasks(real_capacity)
if tasks:
    self.manager_sock.send_multipart([manager_id, pickle.dumps(tasks)])
    # ... 省略计数更新
    tids = [t['task_id'] for t in tasks]
    m['tasks'].extend(tids)
```

值得盯住的是 `pop` 和 `m['tasks'].extend` 中间的那次发送。异常一抛出来，程序走不到最后一行，这批任务既不在待发队列里，也没记到 manager 名下。

[对应 TLA+ 模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexTaskDispatchSendFailure.tla)把这段代码缩成三个动作：`TakeTask` 让发送方从队列取走任务，`SendSuccess` 把任务交给 manager，`SendFailure` 处理发送报错。下面先看失败这一步。

```tla
SendFailure ==
    /\ taskState = "inflight"
    /\ owner = "sender"
    /\ IF USE_FIXED
          THEN /\ taskState' = "queued"
               /\ owner' = "queue"
          ELSE /\ taskState' = "lost"
               /\ owner' = "none"

NoTaskLoss == taskState # "lost"
```

上面略去了 `sendState` 的更新。两个 [TLC 配置文件](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexTaskDispatchSendFailureCurrent.cfg)检查的都是 `NoTaskLoss`，只改 `USE_FIXED` 的值。走 `TakeTask → SendFailure` 时，Current（`FALSE`）会走到 `lost`，触发反例（`rc=12`）。把它设成 `TRUE`，Fixed 会把任务放回队列，检查通过（`rc=0`）。Python 探针也通过了。重新入队是模型里的候选处理方式，所审计的 Parsl 源码仍按上面的顺序运行。[项目进展记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/progress-log.md)

![BUG-335 所有权状态图：队列出队后发送异常，Current 丢失任务，Fixed 候选协议重新入队](https://www.haibinlaiblog.top/images/parsl-tla/parsl-bug335-ownership.svg)

图 2：蓝色是发送前的所有权流转，红色是 Current 反例，绿色是 Fixed 候选行为。图中的 `sender` 指 `process_tasks_to_send` 暂时持有的本地批次，不代表额外的 Parsl 进程。

[运行探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_htex_task_dispatch_send_failure_runtime.py)是个很小的 Python 测试。它直接调用 `Interchange` 的分发方法，用一个每次调用 `send_multipart` 都会抛 `OSError` 的替身代替 socket。然后它看两处：待发队列里还有没有任务，manager 的任务表里有没有登记。

```python
with self.assertRaises(OSError):
    interchange.process_tasks_to_send({b"manager-1"}, monitoring_radio=None)

self.assertEqual(pending, [])
self.assertEqual(interchange._ready_managers[b"manager-1"]["tasks"], [])
```

两处都是空的。这就把模型里的“任务没有持有者”对回了这一次 Python 方法调用。至于真实集群里多久会遇到这样的发送错误、调用方最后会等多久，这个测试测不到。[BUG-335 记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

### 4.2 消息报错和 Future 取消

BUG-336 查的是命令接收。[模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexCommandIngressIsolation.tla)用 `ReceiveMalformedCommand` 表示畸形命令帧。Current 会把 interchange 带到 `crashed`，违反 `InterchangeSurvives`。[探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_htex_command_ingress_isolation_runtime.py)查了 Python 里的异常出口，观察到接收异常从 `process_command` 抛了出去。BUG-337 查命令回复发送失败，BUG-338 查心跳 ACK 发送失败。这三处都在问：一个通道出了错，后面独立的任务和结果处理还能不能继续？[三项记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

`join_app` 也有类似的异常出口（BUG-011）。内层 Future 被取消以后，外层回调走到下面这一行，`Future.exception()` 会抛 `CancelledError`。[一行](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/dataflow/dflow.py#L472-L483)

```python
je = joinable.exception()
```

[Current/Fixed 模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/dataflow/ParslJoinSingleCancellation.tla)把外层正在等待内层的 `joining` 状态、回调抛异常和外层 Future 的终态放在一起检查。[端到端探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_join_cancellation_end_to_end_runtime.py)用真实的 `@join_app` 跑了一遍，观察到 `outer.result(timeout=0.2)` 超时，`outer.done()` 还是假。也就是说，内层取消以后，外层的调用方在这次测试里等不到一个结束状态。[BUG-011 记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

### 4.3 BUG-139：任务成功了，怎么又报 worker 丢失

worker 算完任务以后，会先把成功结果放进结果队列，然后才从 `tasks_in_progress` 删掉这条任务。[源码行](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/process_worker_pool.py#L821-L824)

```python
result_queue.put(pkl_package)
tasks_in_progress.pop(worker_id)
```

这两行中间还有一行 `del`，这里略去了。如果 worker 在任务表清理之前退出，负责检测 worker 退出的 [watchdog](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/process_worker_pool.py#L447-L466)就可能从旧记录里读到同一个任务，再发一份 `WorkerLost`。这样，同一个任务先报成功，又报 worker 丢失。[BUG-139 模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/executors/ParslHtexWatchdogResultRace.tla)把结果入队、删除任务记录和 watchdog 扫描分成三步。[探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_htex_watchdog_result_race_runtime.py)保留一份旧任务记录，观察到了两条消息。它测的是这两条消息能否同时产生，真正的多进程竞态有多常见，还没有数据。[项目记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

## 5. 实验跑了哪些，数字该怎么读

这个快照有 676 个 `.tla` 模块、1478 个 `.cfg` 文件、490 个运行探针文件和 761 个 `unittest` 方法。[验证报告](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/v0.1-report.md)记下了两组历史回归：754/754 个基础 TLC 配置通过，486/486 个命名 Python 运行条目通过。这次写文章沿用那份记录。基础 TLC 回归用 `-simulate` 跑有限条轨迹，因此通过只说明抽查的轨迹里没有撞到违例。[TLC 脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/tlc_foundational_smoke.sh) · [运行探针脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/runtime_foundational_smoke.sh)

读 Current 的结果时，我会打开 TLC 日志找被违反的那个不变量。[近期模型脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/tlc_recent_models.sh)只看退出码是否非零，它也可能把别的错误标成预期反例。日志里的性质名称、配置和 Python 探针能帮忙查清楚那次运行究竟发现了什么。

| 指标 | 仓库记录 | 应如何理解 |
| --- | ---: | --- |
| TLA+ 模块 / TLC 配置文件 | 676 / 1478 | 文件规模，不等于独立性质数 |
| 基础 TLC 回归 | 754 / 754 通过 | 有限模拟的历史结果 |
| Python 运行条目 | 486 / 486 通过 | 多数为局部故障注入或本地资源探针 |
| bug ledger | 318 条，约 317 个数字 ID | 含旧问题的细化记录；不是上游确认缺陷数 |
| AI 对照实验 | 20 个预定任务；尚无比较结果 | 15 个正例、5 个缺失关键信息的控制例 |

### 5.1 反例和状态空间怎么画

Mocket 的图 2 给状态间的箭头标上了动作名，读图时就能照着走一遍反例[16]。上面的图 2 也用了这个办法。多粒度建模论文把状态数、搜索深度和检查时间列在一起[17]，下一节也会看看同一个模型改几个参数会发生什么。Specula 的图 8 比的是许多独立反例的长度[22]。我们这批记录没有统一保存每个 BUG 的原始轨迹，手头的数据更适合画状态空间的变化。

### 5.2 多几个输出块，TLC 要多查多少状态

我拿同一个 [`ParslPipeline.tla`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslPipeline.tla)做了 12 组检查，让 `CHUNKS` 从 1 到 4、`MAX_RETRIES` 从 0 到 2。其余设置沿用 [`ParslPipelineSmoke.cfg`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslPipelineSmoke.cfg)，`USE_FIXED` 设为 `TRUE`。[可复现脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/measure_blog_pipeline.py)用一个 worker 做广度优先搜索，把每组配置的有限状态空间搜完。12 组都检查了同样七个不变量，没有找到违例。Blast 也研究过一次检查多组 TLA+ 配置的问题[20]，这里用的是普通 TLC。每组生成了多少状态、其中多少个不同、最深查到哪一层，以及使用的工具版本，都可以在 [原始结果 JSON](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/data/blog_pipeline_scaling.json)里找到。

![ParslPipeline 有限模型状态空间随输出块数和最大重试次数增长；左图为不同状态数，右图为完整搜索的最大图深度](https://www.haibinlaiblog.top/images/parsl-tla/parsl-pipeline-state-scaling.svg)

图 3 左边是可达的不同状态数。1 个输出块且不重试时有 **16** 个状态。输出块增至 4 个且允许重试 2 次时，状态数涨到 **1210**。单独看一个参数也一样：把最大重试次数固定为 2，状态数随块数从 196 增到 1210。固定 4 个输出块，状态数随最大重试次数从 94 增到 1210。右图中，最大搜索深度从 13 增至 33。这个深度按整个状态图计算，和某条反例走了几步是两个指标。这些数字说的是这个有限模型有多大，拿它们估算 Parsl 实际跑多快就用错了。

复现时从 [TLA+ 官方发布页](https://github.com/tlaplus/tlaplus/releases)取得 `tla2tools.jar`，在仓库根目录运行：

```bash
python3 scripts/measure_blog_pipeline.py --java /path/to/java --jar /path/to/tla2tools.jar
python3 scripts/render_blog_figures.py
```

### 5.3 仓库里的模型都在查什么

![Parsl TLA+ 仓库各主题下的模型模块和配置文件数量](https://www.haibinlaiblog.top/images/parsl-tla/parsl-model-inventory.svg)

图 4 按 `models/` 的目录数文件。Executors/HTEX 和 Providers 文件最多，因为这个项目主要查跨进程通信和资源生命周期。一份模型也可以换几组常量，各用一个 `.cfg` 检查，所以读这张图适合找项目把精力花在了哪里。[可重绘源码](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/render_blog_figures.py)

[AI4TLA+ v1 研究设计](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/research/ai4tla-v1/README.md)预留了 20 道题，想比较两种做法：一组 agent 自由查，另一组必须交代源码位置、模型动作、要检查的性质、TLC 结果以及 Python 探针。15 个正例已有机器检查过的候选答案。另 5 个故意省掉关键信息，看看 agent 会不会在证据不足时答 `UNKNOWN`。专家判定、跨模型复跑和盲评都还没做完，目前没有两组发现率或误报率的比较数据。[112 条按关键词识别的完整阶段链](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/ai4tla-text-network-workflow.md)里的 112 条完整阶段链是按关键词数出来的流程记录，逐条独立复核要另做。

正式比较时，一道题就给一个固定的源码窗口和一个失败场景。两组 agent 用同样的源码、工具和预算，实验时都看不到现成的 ledger 答案。评分分别数成功复现、缺乏依据的缺陷断言、模型与源码对不上的地方，以及证据不足时是否回答 `UNKNOWN`。题目名称可能泄漏线索，评分对名称的敏感性也要留意[25,28]。这些条件已经写进 [研究设计](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/research/ai4tla-v1/README.md)。

## 6. 再回到那个出队的任务

回头看 BUG-335，我最需要 AI 帮忙的是沿源码查一件具体的事：任务出队后，发送报错会走哪条路？我得亲自确认模型保留了这个顺序，以及“任务失去所有权”在实现里到底指什么。TLC 给了我一条很短的轨迹，Python 探针则让我看到，出错以后队列和 manager 的任务表确实同时空着。

如果只把分发写成一步，这个问题会直接从模型里消失。为了找到它，我只需要把出队、发送和登记分开。这样，TLC 才有机会走到发送失败的那一步。

## 参考文献

文献按主题排列。预印本标明为预印本；Parsl 官方文档是架构与 API 的一手资料，而非同行评审论文。

1. Leslie Lamport. “The Temporal Logic of Actions.” *ACM Transactions on Programming Languages and Systems*, 1994. [作者论文](https://lamport.azurewebsites.net/pubs/lamport-actions.pdf).
2. Leslie Lamport. *Specifying Systems: The TLA+ Language and Tools for Hardware and Software Engineers*. Addison-Wesley, 2002. [作者书页](https://lamport.azurewebsites.net/tla/book.html).
3. Yuan Yu, Panagiotis Manolios, and Leslie Lamport. “Model Checking TLA+ Specifications.” *CHARME*, 1999. [作者论文](https://lamport.azurewebsites.net/pubs/yuanyu-model-checking.pdf).
4. Leslie Lamport. “The PlusCal Algorithm Language.” 2009. [作者论文](https://lamport.azurewebsites.net/pubs/pluscal.pdf).
5. Kaustuv Chaudhuri et al. “Verifying Safety Properties with the TLA+ Proof System.” *IJCAR*, 2010. [论文](https://arxiv.org/abs/1011.2560).
6. Denis Cousineau et al. “TLA+ Proofs.” *FM*, 2012. [论文](https://arxiv.org/abs/1208.5933).
7. Chris Newcombe et al. “How Amazon Web Services Uses Formal Methods.” *Communications of the ACM*, 2015. [作者提供的节选](https://lamport.azurewebsites.net/tla/amazon-excerpt.html).
8. Igor Konnov, Jure Kukovec, and Thanh-Hai Tran. “TLA+ Model Checking Made Symbolic.” *OOPSLA*, 2019. [DOI](https://doi.org/10.1145/3360549).
9. Igor Konnov, Markus Kuppe, and Stephan Merz. “Specification and Verification with the TLA+ Trifecta: TLC, Apalache, and TLAPS.” *ISoLA*, 2022. [作者论文](https://members.loria.fr/SMerz/papers/2022-isola.pdf).
10. Rodrigo Otoni et al. “Symbolic Model Checking for TLA+ Made Faster.” *TACAS*, 2023. [出版页](https://doi.org/10.1007/978-3-031-30823-9_7).
11. Yadu Babuji et al. “Parsl: Pervasive Parallel Programming in Python.” *HPDC*, 2019. [项目论文](https://parsl-project.org/publications/babuji19parsl.pdf).
12. Parsl 项目. “Overview.” [官方文档](https://parsl.readthedocs.io/en/desc/userguide/overview.html).
13. Parsl 项目. “Executors.” [官方文档](https://parsl.readthedocs.io/en/stable/userguide/configuration/executors/).
14. Parsl 项目. “Futures.” [官方文档](https://parsl.readthedocs.io/en/stable/userguide/workflows/futures.html).
15. Parsl 项目. “Staging Data Files.” [官方文档](https://parsl.readthedocs.io/en/stable/userguide/advanced/data.html).
16. Dong Wang et al. “Model Checking Guided Testing for Distributed Systems.” *EuroSys*, 2023. [作者论文](https://wsdou.github.io/papers/2023-eurosys-mocket.pdf).
17. Lingzhi Ouyang et al. “Multi-Grained Specifications for Distributed System Model Checking and Verification.” *EuroSys*, 2025. [作者论文](https://tianyin.github.io/pub/mspec.pdf).
18. Horatiu Cirstea et al. “Validating Traces of Distributed Programs Against TLA+ Specifications.” *SEFM*, 2024. [论文](https://arxiv.org/abs/2404.16075).
19. Finn Hackett and Ivan Beschastnikh. “TraceLinking Implementations with Their Verified Designs.” *OOPSLA*, 2025. [作者论文](https://www.cs.ubc.ca/~bestchai/papers/oopsla25-trace-link.pdf).
20. Paul Somson and Alcino Cunha. “Verifying Multiple TLA+ Configurations with Blast.” *FormaliSE*, 2025. [DOI](https://doi.org/10.1109/FormaliSE66629.2025.00020).
21. Zhiyong Chen et al. “ModelWisdom: An Integrated Toolkit for TLA+ Model Visualization, Digest and Repair.” arXiv 预印本, 2026. [论文](https://arxiv.org/abs/2602.12058).
22. Qian Cheng et al. “Specula: Scaling Formal Specifications for Autonomous Model Checking of System Code.” arXiv 预印本, 2026. [论文](https://arxiv.org/abs/2607.25333).
23. TLA+ Foundation. “GenAI-accelerated TLA+ Challenge.” 2025. [挑战说明](https://foundation.tlapl.us/challenge/index.html).
24. Arslan Bisharat et al. “Can LLMs Write Correct TLA+ Specifications? Evaluating Natural-Language-to-TLA+ Generation.” arXiv 预印本, 2026. [论文](https://arxiv.org/abs/2606.05792).
25. Arslan Bisharat et al. “TLA+-Bench: An Execution-Grounded Benchmark and Dataset for Natural-Language to TLA+ Specification Generation.” arXiv 预印本, 2026. [论文](https://arxiv.org/abs/2607.23425).
26. Eric Spencer et al. “TLA-Prover: Verifiable TLA+ Specification Synthesis via Preference-Optimized Low-Rank Adaptation.” *ICSOFT*, 2026. [论文](https://arxiv.org/abs/2606.06133).
27. Qian Cheng et al. “TLAPS-Bench: Formally Proving Correctness of Real-World System Specifications with TLA+ Proof System.” arXiv 预印本, 2026. [论文](https://arxiv.org/abs/2611.02849).
28. Arslan Bisharat et al. “ALIAS: Evaluating Performance and Memorization in LLM-Written TLA+ Specifications.” arXiv 预印本, 2026. [论文](https://arxiv.org/abs/2610.29767).
29. Leslie Lamport and Stephan Merz. “Auxiliary Variables in TLA+.” 2017. [作者论文](https://lamport.azurewebsites.net/pubs/auxiliary.pdf).
30. Leslie Lamport. “Specifying Concurrent Systems with TLA+.” 1999. [作者论文](https://lamport.azurewebsites.net/pubs/lamport-spec-tla-plus.pdf).
