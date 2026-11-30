---
title: AI 能把一个大型分布式库建模到多深？以 Parsl 的 TLA+ 审计为例
slug: ai-tla-parsl-audit
description: 从 HTEX 任务所有权反例出发，追踪源码、TLA+ 模型和 Python 故障探针，讨论 AI 辅助形式化审计的深度与证据边界。
publishedAt: 2026-11-29
category: Research
tags: [TLA+, Parsl, Formal Methods, Distributed Systems, AI]
language: zh-CN
draft: false
featuredBannerImage: images/parsl-tla/cover.png
showCitation: true
cardImage: "https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-11/ai-tla-parsl-audit.webp"
---

> 本文基于 [`tla-plus-parsl`](https://github.com/HaibinLai/tla-plus-parsl) 仓库的 `4424eb0` 版本。文中的 BUG 编号是项目内部的审计记录，不代表 Parsl 上游已经确认或修复相应问题。

## 摘要

给一个分布式系统写 TLA+ 规范，难点往往不是把代码翻译成状态机，而是决定哪些细节必须留下。本文以 Python 工作流库 Parsl 为对象，介绍一次 AI 辅助的有限协议审计：从源码中找出任务、消息和 Future 的所有权边界，写出与当前实现对应的 **Current** 模型，再写表达候选安全协议的 **Fixed** 模型，用 TLC 和定向 Python 探针检查两者。重点案例是 HTEX 分发任务时，任务已经出队而 ZeroMQ 发送失败，导致它既不在待发队列中，也未登记到 manager。我们讨论模型覆盖到哪里、为什么“建模越深”不等于“把每行代码都写进去”，并报告仓库已有的回归数据及其证据边界。

## 1. 引言：从设计模型走向真实代码

TLA+ 在工业分布式系统中并不新。它建立在动作时序逻辑之上，既有系统性的规范语言和教材，也有针对并发系统的早期实例[1,2,30]。AWS 工程师在 2015 年发表的经验报告中，描述了用精确设计模型检查复杂故障交错的实践；一个 DynamoDB 算法问题的最短反例需要 35 个高层步骤[7]。这个例子说明，单独测试某个函数通常难以覆盖跨组件的执行次序。

近年的变化有两条。一条是工具链：TLC 的显式状态检查已有较长历史[3]，Apalache 则提供基于 SMT 的符号检查，并持续改进性能[8–10]。另一条是 AI 开始参与规范生成。TLA+ Foundation 的 2025 年挑战展示了从代码生成规范、再用控制流分析和轨迹校验约束结果的 Specula；基金会同时要求对 AI 生成的规范和不变量使用 TLA+ 工具检查[22,23]。

这为大型库带来一个很自然的期待：AI 可以快速阅读许多执行路径，提出候选状态和失败交错；模型检查器负责回答“在这个有限模型里，坏状态是否可达”。但还有一个更难的问题：**模型是否保留了真实源码中决定问题的那一步？** 如果只把整个 HTEX 写成“提交任务、执行任务、返回结果”，发送失败之前的出队动作就被抹掉；如果照搬 Python 对象、线程和每个后端，状态空间又会失控。本文要研究的正是这个抽象层级。

## 2. 背景：TLA+ 与 Parsl

TLA+ 把系统描述为状态与状态间的动作。规范可以写成 `Init /\ [][Next]_vars`：初始状态满足 `Init`，后续每一步满足 `Next` 或停顿。我们再给它一个性质，例如“任务不会失去所有权”。PlusCal 提供更接近算法伪代码的表示并可翻译成 TLA+[4]；TLAPS 则用于构造机器检查的证明[5,6]。本文主要使用 TLC：它能对给定的有限实例找反例[3]；本仓库的主要回归脚本进一步使用 `-simulate` 运行有限次轨迹，因此其“通过”尤其不能读作全状态空间证明。[回归脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/tlc_foundational_smoke.sh)

Parsl 让 Python 函数以 App 的形式异步运行，调用会返回 Future；DataFlowKernel（DFK）根据依赖关系安排任务，executor 把任务交给本地线程或远端资源[11–14]。文件依赖还有独立的数据暂存路径[15]。HighThroughputExecutor（HTEX）通过 provider 申请节点、让 worker 连接回来，并在主进程与 manager/worker 间传递任务和结果[11,13]。2019 年 Parsl 论文的 Figure 1 和官方执行概览提供了原始架构图[11,12]；下面这张图是依据它们**重新绘制的审计视角**，专门标出本项目关心的边界。

![Parsl 执行路径：DFK、待发队列、Interchange、Manager/Worker 和结果接收；红色标出出队后发送前的窗口](https://www.haibinlaiblog.top/images/parsl-tla/parsl-audit-architecture.svg)

图 1：Parsl 执行路径与本文的主案例。结构依据 Parsl 原论文及官方文档绘制；虚线标注的是模型需要保留的失败窗口。

## 3. 方法：让 AI 提议模型，让证据约束模型

仓库把通信作为首要范围，把异步交错与终态处理作为第二范围。[建模目标](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/modeling-goal.md)列出了 HTEX 的 task/result/command/ACK/heartbeat 消息、序列化边界、重试、取消、回调和关闭路径。它并不追求 Parsl 的逐行重实现。具体选择是：**保留会改变可观察正确性的状态转移，折叠与该性质无关的计算细节。**

一个基本区分是“逻辑任务”与“物理执行尝试”。用户看到的任务 A 只有一个 Future，但它可能先运行 `(A,0)`，超时后又运行 `(A,1)`；旧尝试的结果晚到，不能覆盖新尝试的终态。因此 [核心模型说明](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/overview.md)把任务、尝试、传输消息、Future/monitoring 分开。一些[跨层模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslPipelineTimed.tla)进一步组合两个有依赖的任务、deadline、manager 心跳、迟到结果和监控状态。这是为了检查层间契约，而不是模拟无限大的 DAG 或真实网络时钟。状态变量与实现对象不必一一对应；TLA+ 关于辅助变量与精化映射的讨论提供了更一般的理论背景[29]，但本文没有给出形式化精化证明。

实际工作流程可以写成五步：① 在源码中定位一个具体动作和异常出口；② 明确谁持有任务或结果，以及什么状态绝不应出现；③ 用 **Current** 表达所审计源码的顺序，用 **Fixed** 表达候选安全顺序；④ 对前者寻找反例、对后者做有限检查；⑤ 用可控的 Python 探针触发同一个实现边界，并把源码、模型、探针和结论记入 [bug ledger](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)。这是仓库的[新增发现准入条件](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/modeling-goal.md)，也是 AI 写模型时最重要的人工检查点。

这里 AI 的任务不是“读到一行可疑代码就宣布发现 bug”。它需要在较长的调用链中提出候选假设，例如任务被 `pop` 后，异常处理究竟会重新入队、向 Future 报错，还是交给另一个对象继续持有。接着必须沿源码追到异常边界，并检查测试替身是否改变了关键顺序。模型里的 `NoTaskLoss` 也要对应用户能观察的任务结局；一个仅仅禁止模型进入自己造出的 `bad` 状态、却找不到源码动作支撑的性质，没有审计价值。Current 与 Fixed 并排保留，使“观察到的实现行为”和“希望实现的协议”不会混成一个故事。

模型的“深度”由问题决定。研究发送失败，需要保留“出队”和“发送成功”两个不同动作；研究迟到结果，需要保留 `(task, attempt)` 身份；研究 `join_app`，需要保留 Future 回调能同步抛异常的语义。相反，用户函数的内部运算、任意 Python 对象图、所有调度器后端和操作系统线程调度，大多可以抽象成有限事件。多粒度建模研究也把这一取舍明确为可检查性与代码对应关系之间的问题[17]。若一个模型连源码中的关键动作都没有，TLC 运行成功也回答不了原来的问题。

| 要回答的问题 | 模型必须留下 | 可以折叠的细节 | 代表性模型 |
| --- | --- | --- | --- |
| 发送失败会丢任务吗？ | 出队、发送、所有权交接 | 消息的真实字节 | [`ParslHtexTaskDispatchSendFailure`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexTaskDispatchSendFailure.tla) |
| 重试后能接受旧结果吗？ | 逻辑任务与 `(task, retryIndex)` | 用户函数的内部计算 | [`ParslTimeoutRetryStaleResult`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslTimeoutRetryStaleResult.tla) |
| 取消的内层 Future 会悬挂外层吗？ | 回调、异常、外层终态 | 任意 Python 对象图 | [`ParslJoinSingleCancellation`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/dataflow/ParslJoinSingleCancellation.tla) |

### 3.1 相关工作与本文定位

模型与实现之间的距离，是形式化方法落地时反复出现的问题。Mocket 从模型检查产生的轨迹构造分布式系统测试[16]；多粒度规范工作讨论如何按性质选择模型细节[17]；轨迹验证与 TraceLink 则从运行记录出发，检查实现行为是否可被规范接受[18,19]。本文的定向探针规模更小：它只隔离一个异常窗口，不能替代端到端轨迹验证。Blast 研究一次验证多个 TLA+ 配置的办法[20]，与本文在同一模型上改变常量的实验口径相关；ModelWisdom 把状态图、摘要和修复建议放进交互式分析流程[21]，提醒我们反例需要被人读懂。

AI 生成规范的研究也在迅速增加。Specula 直接从系统代码构造可检查的模型[22]，TLA+ Foundation 的挑战给这一方向提供了公开任务[23]。自然语言到 TLA+ 的实证评估[24]与按执行行为评分的 TLA+-Bench[25]都说明，语法通过不等于语义正确；TLA-Prover 尝试把验证反馈用于生成过程[26]，TLAPS-Bench 则把问题推进到机器检查的证明[27]。ALIAS 进一步指出，基准题目的命名与评分规则会影响对模型能力的判断[28]。因此，本文的 AI 结论限于仓库已有的审计流程和个案；它没有把文件数或一次 TLC 通过率当作 AI 发现能力的比较实验。

## 4. 发现：从一条反例追到源码

### 4.1 BUG-335：发送失败后的任务所有权

在[研究任务清单指定的 Parsl 源码修订](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/interchange.py#L549-L568)中，`Interchange.process_tasks_to_send` 先调用 `get_tasks(real_capacity)` 取出待发任务，再执行 `manager_sock.send_multipart(...)`，成功后才登记 manager 持有的任务。如果发送抛异常，出队已经发生，后两步没有完成。问题不是任务计算错了，而是系统中没有可恢复它的所有者。

下面是同一文件中 [`get_tasks`](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/interchange.py#L203-L211) 与 [`process_tasks_to_send`](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/interchange.py#L561-L568) 的节选；中间省去了与本问题无关的代码：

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

注释由本文添加，代码行保持原顺序。`pop` 并不是一次成功投递；`m['tasks'].extend` 又在发送之后。异常恰好落在这两处之间时，原先的队列所有权已撤销，新的 manager 所有权还没有建立。

[对应 TLA+ 模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexTaskDispatchSendFailure.tla)只有三个主要动作：`TakeTask` 把所有权从队列转给 sender，`SendSuccess` 完成投递，`SendFailure` 模拟发送失败。决定性的模型片段是：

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

节选省略了 `sendState` 的更新；完整定义见链接。两个 [TLC 配置文件](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexTaskDispatchSendFailureCurrent.cfg)的差别只是 `USE_FIXED` 的取值：Current 为 `FALSE`，Fixed 为 `TRUE`，二者都检查 `NoTaskLoss`。因此 `TakeTask → SendFailure` 在 Current 到达 `lost`，Fixed 则重新入队。[项目进展记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/progress-log.md)保存了当时的实际运行结果：Current 返回反例（`rc=12`），Fixed 通过（`rc=0`），定向 Python 探针也通过。Fixed 是**候选修复协议**，并不表示 Parsl 源码已经被修改。

![BUG-335 所有权状态图：队列出队后发送异常，Current 丢失任务，Fixed 候选协议重新入队](https://www.haibinlaiblog.top/images/parsl-tla/parsl-bug335-ownership.svg)

图 2：蓝色是发送前的所有权流转，红色是 Current 反例，绿色是 Fixed 候选行为。图中的 `sender` 指 `process_tasks_to_send` 暂时持有的本地批次，不代表额外的 Parsl 进程。

[运行探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_htex_task_dispatch_send_failure_runtime.py)直接调用 `Interchange` 的该方法，用一个 `send_multipart` 必定抛 `OSError` 的 socket double 注入故障。它的核心断言如下：

```python
with self.assertRaises(OSError):
    interchange.process_tasks_to_send({b"manager-1"}, monitoring_radio=None)

self.assertEqual(pending, [])
self.assertEqual(interchange._ready_managers[b"manager-1"]["tasks"], [])
```

这是**方法级确定性复现**，没有宣称在真实集群中测到了发生概率，也没有证明用户 Future 在每一种部署里都会永久等待。模型与探针合起来支持的是这条具体所有权缺口。[BUG-335 记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

### 4.2 同一协议的其他断点

这条思路也能检查消息入口和回复出口。BUG-336 的[模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/serialization/ParslHtexCommandIngressIsolation.tla)把畸形命令帧表示为 `ReceiveMalformedCommand`：Current 分支让 interchange 进入 `crashed`，与 `InterchangeSurvives` 冲突；[探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_htex_command_ingress_isolation_runtime.py)注入接收异常，验证它会从 `process_command` 逸出。BUG-337 与 BUG-338 分别针对命令回复发送和心跳 ACK 发送失败，问题都是一个通道上的异常可能中断随后独立的任务或结果处理。[三项记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

另一类断点不在网络上。BUG-011 的 `join_app` 场景中，内部 Future 取消后，回调读取 `Future.exception()` 会抛 `CancelledError`。源码中关键的[一行](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/dataflow/dflow.py#L472-L483)是：

```python
je = joinable.exception()
```

项目的[Current/Fixed 模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/dataflow/ParslJoinSingleCancellation.tla)保留 `joining`、回调异常及外层终态；使用真实 `@join_app` 的[端到端探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_join_cancellation_end_to_end_runtime.py)进一步观察到 `outer.result(timeout=0.2)` 超时，且 `outer.done()` 为假。它提醒我们，Future 的回调行为也是分布式工作流的一部分。[BUG-011 记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

### 4.3 BUG-139：一个结果，两个终态消息

更深一层的交错发生在 worker 与 watchdog 之间。worker 把成功结果放入结果队列后，才从 `tasks_in_progress` 中删除任务。相邻的[源码行](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/process_worker_pool.py#L821-L824)暴露了窗口：

```python
result_queue.put(pkl_package)
tasks_in_progress.pop(worker_id)
```

这里省略了两行之间的 `del`。如果 worker 恰好在此间死亡，[watchdog](https://github.com/Parsl/parsl/blob/139caab94a7f2eb306512f9107b992c825974de8/parsl/executors/high_throughput/process_worker_pool.py#L447-L466)仍可能从旧映射取到同一任务，再生成一份 `WorkerLost` 结果。因此“成功”和“worker 丢失”可能成为两个终态消息。[BUG-139 模型](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/executors/ParslHtexWatchdogResultRace.tla)保留结果入队、任务表删除和 watchdog 扫描三个独立动作；[探针](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/tests/test_htex_watchdog_result_race_runtime.py)用构造出的旧映射观察双重发布。探针没有制造真实的多进程竞态，因此它支持协议窗口存在，却不能量化真实部署中的触发频率。[项目记录](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/bug-ledger.md)

## 5. 实验与证据：我们已经量到了什么

仓库在当前快照中含 676 个 `.tla` 模块、1478 个 `.cfg` 文件、490 个运行探针文件。其[验证报告](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/v0.1-report.md)记录了 754/754 个基础 TLC 配置及 486/486 个命名 Python 运行条目通过；仓库另有 761 个 `unittest` 方法。这些是**仓库记录的既往回归结果**，本文没有在新环境重跑。TLC 脚本使用 `-simulate`，所以这些数字表示所设模拟次数下没有发现违反性质的轨迹，而非每个配置均已穷尽搜索。[TLC 脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/tlc_foundational_smoke.sh) · [运行探针脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/runtime_foundational_smoke.sh)

对 Current 反例还需多一道审查：[近期模型脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/tlc_recent_models.sh)把非零退出码作为“预期反例”的自动化信号，并不逐条解析错误是否确为指定不变量的违反。因此，论文式的结论应查看对应 TLC 日志、配置中的性质名称以及运行探针，而不能仅凭脚本显示 `PASS`。

| 指标 | 仓库记录 | 应如何理解 |
| --- | ---: | --- |
| TLA+ 模块 / TLC 配置文件 | 676 / 1478 | 文件规模，不等于独立性质数 |
| 基础 TLC 回归 | 754 / 754 通过 | 有限模拟的历史结果 |
| Python 运行条目 | 486 / 486 通过 | 多数为局部故障注入或本地资源探针 |
| bug ledger | 318 条，约 317 个数字 ID | 含旧问题的细化记录；不是上游确认缺陷数 |
| AI 对照实验 | 20 个预定任务；尚无比较结果 | 15 个正例、5 个缺失关键信息的控制例 |

### 5.1 从往年论文借鉴什么图

Mocket（EuroSys 2023）的 Figure 2 把 TLC 产生的状态空间画成有动作标签的图，适合解释抽象状态如何导向实现测试[16]；多粒度建模论文（EuroSys 2025）在结果表中同时报告状态数、搜索深度和检查时间，强调模型粒度与可检查性之间的成本[17]；Specula 的 Figure 8 使用大量独立发现的反例长度绘制分布[22]。本文的图 2 借鉴第一种“可读反例”的表达；下面的图 3 则借鉴第二种“同一模型改变参数”的实验组织。仓库没有保存足以重建每个 BUG 的统一原始反例长度数据，所以目前不能仿照 Specula 画反例长度 CDF。

### 5.2 新增实验：有限状态空间随参数如何增长

我用[可复现脚本](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/measure_blog_pipeline.py)对同一个 [`ParslPipeline.tla`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslPipeline.tla)做了 12 组**穷尽** TLC 检查：`CHUNKS ∈ {1,2,3,4}`，`MAX_RETRIES ∈ {0,1,2}`，其余设置沿用 [`ParslPipelineSmoke.cfg`](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/models/core/ParslPipelineSmoke.cfg)，`USE_FIXED = TRUE`。脚本使用单 worker、广度优先搜索，**没有**使用 `-simulate`；每组均在所列七个不变量下完成，未发现违反性质的状态。按配置比较有限状态空间，与 Blast 提出的多配置验证问题相呼应，但这里没有实现其算法[20]。全部参数、生成状态数、不同状态数、最大搜索深度及工具版本保存在[原始结果 JSON](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/data/blog_pipeline_scaling.json)。

![ParslPipeline 有限模型状态空间随输出块数和最大重试次数增长；左图为不同状态数，右图为完整搜索的最大图深度](https://www.haibinlaiblog.top/images/parsl-tla/parsl-pipeline-state-scaling.svg)

图 3：固定模型中的参数敏感性。只含 1 个输出块且不重试时有 **16** 个可达不同状态；4 个输出块、最多重试 2 次时为 **1210** 个。固定 2 次重试，输出块从 1 增至 4，状态数从 196 增至 1210；固定 4 个输出块，最大重试从 0 增至 2，状态数从 94 增至 1210。右侧深度从 13 到 33，**是完整状态图的最大搜索深度，并非 bug 反例长度**。这解释了为什么模型中每增加一个细节都要问它是否服务于目标性质；此图不能外推为 Parsl 运行速度或其他模型的复杂度定律。

复现时从 [TLA+ 官方发布页](https://github.com/tlaplus/tlaplus/releases)取得 `tla2tools.jar`，在仓库根目录运行：

```bash
python3 scripts/measure_blog_pipeline.py --java /path/to/java --jar /path/to/tla2tools.jar
python3 scripts/render_blog_figures.py
```

### 5.3 模型库的范围，而不是“验证覆盖率”

![Parsl TLA+ 仓库各主题下的模型模块和配置文件数量](https://www.haibinlaiblog.top/images/parsl-tla/parsl-model-inventory.svg)

图 4：当前 `models/` 目录的文件盘点。Executors/HTEX 和 Providers 文件最多，与项目对跨进程通信、资源生命周期的重点一致；但一个 `.cfg` 可以重复检查同一模型的不同常量，文件数不表示独立性质数量、源码覆盖率或已确认 bug 数。绘图脚本直接按目录计数，见[可重绘源码](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/scripts/render_blog_figures.py)。

最后一行尤其重要。[AI4TLA+ v1 研究设计](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/research/ai4tla-v1/README.md)冻结了 20 个任务槽位，计划比较自由式 agent 与强制填写“源码→动作→不变量→TLC→探针→结论”证据链的 agent。15 个正例已有机器检查的候选 gold，5 个控制例旨在检验模型是否会在证据缺失时回答 `UNKNOWN`。独立专家判定、模型间重复试验和盲评尚未完成，所以本文不能报告“AI 提高了多少发现率”或“证据门槛降低了多少误报”。项目对会话的统计，例如[112 条按关键词识别的完整阶段链](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/docs/ai4tla-text-network-workflow.md)，也只是过程描述，不能当作 112 个已独立复核的发现。

若要把它写成正式实验，比较单位应是一个**有固定源码窗口的失败问题**，而不是提交数或模型文件数。两组 agent 应拿到相同的源码、工具和预算，在看不到既有 ledger 答案的隔离环境中运行；评分要分别统计正确复现、无根据的缺陷断言、源码与模型不匹配，以及证据不足时能否克制地说 `UNKNOWN`。这种设计也需要注意基准题目的泄漏和评分对名称的敏感性[25,28]。[研究设计](https://github.com/HaibinLai/tla-plus-parsl/blob/5df653aeded0b50eaa6df639f2494b2834525f57/research/ai4tla-v1/README.md)已经写下这些控制原则，但目前只是设计和候选题库，不是已完成的因果比较。

## 6. 讨论与结语

这次审计得到的经验不是“AI 能自动证明大型库正确”。它展示了一个更可操作的分工：AI 帮助遍历广阔源码和提出候选交错；人负责选择可观察的性质、核对源码与模型是否对应；TLC 检查有限轨迹；运行探针把抽象反例拉回具体方法。模型太浅会漏掉出队、回调和旧尝试的关键顺序；模型太深则失去可检查性。合适的深度，是让一个明确的安全问题有可追溯的源码动作、可解释的反例以及受控的实现证据。

因此，读这个仓库时最有价值的单位不是 676 个模型或 318 条记录，而是一条可以逐环质询的证据链：**源码真的这样转移吗？模型保留了这一转移吗？反例违反的性质与用户可见行为有关吗？探针又验证了其中哪一段？** 当这些问题都能回答，TLA+ 才能从一份漂亮的规范，变成审计大型分布式库的实用工具。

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
