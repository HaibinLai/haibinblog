---
title: "重读 PipeDream：从 1F1B 到梯度延迟"
description: "我认为理解 PipeDream 最好的方式，就是按照作者设计系统时所遇到的问题，一步步推导下去。"
publishedAt: "2026-12-14T12:27:49-06:00"
category: Paper Reading
categories: []
tags: [MLSys, Pipeline Parallelism, Distributed Training]
language: zh-CN
draft: false
showCitation: true
cardImage: https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120650-5fe2d1b7791c.png
cardImageFit: contain
publisherRevision: 6465c984-09c4-428f-a220-12942c968ea4
---

**SOSP 2019** · [PipeDream: Generalized Pipeline Parallelism for DNN Training](https://www.microsoft.com/en-us/research/publication/pipedream-generalized-pipeline-parallelism-for-dnn-training/)

**arXiv 2018** · [PipeDream: Fast and Efficient Pipeline Parallel DNN Training](https://arxiv.org/pdf/1806.03377)

[Large Scale Machine Learning Reading list](https://www.haibinlaiblog.top/posts/large-scale-machine-learning-reading-list/)

这篇文章提出了pipeline parallelism，为后续的AI训练奠定了坚实的基础。

从优化的角度讲，PP的idea其实并不难想。从CPU的五阶段流水线开始，对数据进行一步步处理就已经成为了一个经典的处理模式。不过，PP非常看工作量的大小。如果你的模型或者workload本身就不是很大，再进行拆分的话非常容易造成大量的通信bottleneck。这也是为什么，在AlexNet等早期时代没有PP，因为那时瓶颈主要是大数据，因此大家讲究Data Parallelism，Parameter Server。后来随着ResNet等超级深的DL模型出现，模型越来越大，大家因此使用Tensor/Model Parallelism。但是，如果模型继续变大变深，单纯的TP在“深”上会出问题，比如一次Forward，前面的隐藏层计算完了，开始计算后面的计算层，此时前面的隐藏层就在内存里瞎等浪费了。所以从某种角度上说，PP是一种解放内存的优化方法。从这个角度讲，这也是为什么我们能看到它在很多大模型的训练里出现的多。（很多都是PP2 TP8 DP64等，靠DP scale，因此也让我们不得不思考，其实大部分引擎的优化，也就是到16-64卡就可以结束了，后续都是大DP的情况，这也是为什么许多厂的infra组虽然责任重大，但是卡也不是很多）

> Although data-parallel training works well with some popular models that have high computation to-communication ratios, two important trends threaten its efficacy. First, growing model sizes increase per aggregation communication. Indeed, some widely-used models are large enough that the communication over heads already eclipse computation time, limiting scaling and dominating total training time (e.g., up to 85% of training time for VGG-16 [36]). Second, rapid increases in GPU compute capacity further shift the bottleneck of training towards communication across models. Our results show these effects quantitatively (Figure 1) for three generations of NVIDIA GPUs (Kepler, Pascal, and Volta), across five different DNN models.

作者观察到了两个趋势：

- **模型越来越大**，导致每轮梯度同步的通信量越来越大。
- **GPU 算力越来越强**，计算时间越来越短，使得通信开销占比越来越高。

论文中甚至指出，VGG-16 的通信开销最高可以占训练时间的 **85%**。因此，作者希望找到一种能够减少通信量的并行方式。

> However, even though model paral lelism enables training of very large models, traditional model parallelism can lead to severe underutilization of compute resources since it either actively uses only one worker at a time (if each layer is assigned to a worker) or cannot overlap computation and communication (if each layer is partitioned). In addition, determining how best to partition a DNN model among workers is a challeng ing task even for the most experienced machine learning practitioners [30], often leading to additional inefficiency.

> Goyal et al. [14] uses more efficient implementations of all_reduce, like the recursive halving-and-doubling algorithm and the bucket algorithm to reduce the amount of data being sent over the network [39]. Others have explored techniques from the HPC literature to reduce the overhead of communication [2, 41]. But all these reduction approaches still involve synchronous commu nication patterns, resulting in smaller network stalls that only slightly alleviate the communication bottleneck in troduced due to ever growing model sizes and faster com pute capabilities.

当时的MP并行，只是将不同的层分配给不同的 GPU。是没有互相intra的概念的，它只减少了内存的开销，但是GPU的利用率并不高。从时间线上来看，作者希望实现这样的变化：

```text
传统同步 DP：

计算  [Forward][Backward]        [Forward][Backward]
通信                     [Comm]
                         ↑ GPU 等待

PP 的理想情况：

计算  [Compute 1][Compute 2][Compute 3][Compute 4]
通信             [Comm 1]   [Comm 2]   [Comm 3]
                 ↑ 通信与计算重叠
```

<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem;align-items:start">
  <figure data-paper-figure>
    <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/pipedream/figure-2-data-parallelism-141294fcb363.png" alt="四台机器各自保存完整的神经网络，参数同步在相邻两轮计算之间留下空隙">
  </figure>
  <figure data-paper-figure>
    <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/pipedream/figure-4-pipeline-parallelism-c25760d1c9a3.png" alt="神经网络按层划分给四台机器，相邻阶段在后台传递激活和梯度">
  </figure>
</div>

下面两张图列出了解决方案的效果：

传统的模型并行MP：

<figure data-paper-figure>
  <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120709-7f5ff91c1299.png" alt="传统按层模型并行的时间线中，同一批次的蓝色前向块和绿色反向块依次经过四台机器">
</figure>

新的pipeline并行：（其实在后来，由于PP的广泛使用，大家都默认MP是PP了）

<figure data-paper-figure>
  <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120650-5fe2d1b7791c.png" alt="PipeDream 预热后四台机器交错执行不同批次的前向和反向传播，稳态中空闲区域消失">
</figure>

一个值得注意的事情是，文章用了BSP并行模型来解释他们的工作。这个模型在我们之前的blog里也有做过：[PRAM, BSP, logP Model | Haibin's Blog](https://www.haibinlaiblog.top/posts/pram-bsp-logp-model/)

接下来有一些有趣的细节问题：

- **1F1B**：如何让 GPU 尽可能忙起来？
- **Weight Stashing**：GPU 忙起来之后，如何保证梯度计算的正确性？
- **Gradient Staleness**：即使梯度计算正确了，如何处理梯度过时的问题？

这三个概念其实是环环相扣的。我认为理解 PipeDream 最好的方式，就是按照作者设计系统时所遇到的问题，一步步推导下去。前两个主要是计算机系统问题，第三个则进入了数学优化的范畴。

为了方便理解，我们从一个最简单的例子出发。

## 1. 1F1B（One Forward One Backward）

假设我们有一个四层神经网络，分别部署在两张 GPU 上。

```text
                 Forward
          ────────────────────→

 Input → [Layer 1, 2] → [Layer 3, 4] → Loss
            GPU 0          GPU 1

          ←────────────────────
                 Backward
```

我们将这个神经网络划分为两个 Stage。

- Stage 0 负责前两层。
- Stage 1 负责后两层。

现在，我们有四个 Mini-batch，分别记为 1、2、3、4。

用 $F_i$ 表示第 $i$ 个 Mini-batch 的前向传播，用 $B_i$ 表示其反向传播。

### 最朴素的模型并行 MP

假设每一次前向和反向传播都需要一个单位的时间，忽略通信开销。

```text
时间 →  1  2  3  4  5  6  7  8

GPU 0  F1  ·  · B1 F2  ·  · B2
GPU 1   · F1 B1  ·  · F2 B2  ·
```

其中 `·` 表示 GPU 空闲。

可以发现，每张 GPU 有一半的时间都在等待另一张 GPU 完成计算。这些空闲时间在流水线中被称为 **Pipeline Bubble（流水线气泡）**。那么，当 GPU 1 正在处理第一个 Mini-batch 时，为什么不让 GPU 0 直接开始处理第二个 Mini-batch？

### 先执行所有 Forward，再执行所有 Backward

一种非常自然的调度方法是：

```text
时间 →  1  2  3  4  5  6  7  8  9 10

GPU 0  F1 F2 F3 F4  ·  · B4 B3 B2 B1
GPU 1   · F1 F2 F3 F4 B4 B3 B2 B1  ·
```

这种调度方式通常称为 **All Forward All Backward（AFAB）**，也是 GPipe 所采用的基本调度思想。现在，GPU 的利用率从 50% 提升到了 80%。但这里又一个问题出现了。

我们知道，神经网络在进行反向传播时，需要利用前向传播过程中保存的中间结果（Activations）。假设每个 Mini-batch 在一个 Stage 上产生的 Activation 占用 1 GB 显存。当 GPU 0 执行完四次 Forward 时，它需要保存：

```text
F1 → 保存 Activation 1    1 GB
F2 → 保存 Activation 2    2 GB
F3 → 保存 Activation 3    3 GB
F4 → 保存 Activation 4    4 GB
```

直到反向传播开始，这部分显存才能逐渐释放。如果我们有 128 个 Mini-batch 呢？在不进行重计算的情况下，保存 Activation 的显存开销会随着批次数线性增长。于是，既然 Backward 可以释放 Forward 所占用的显存，为什么不尽早执行 Backward？

### 1F1B 调度

PipeDream 采用的策略是，在流水线完成预热之后，每执行一次前向传播，就执行一次反向传播。

```text
时间 →  1  2  3  4  5  6  7  8  9 10

GPU 0  F1 F2  · B1 F3 B2 F4 B3  · B4
GPU 1   · F1 B1 F2 B2 F3 B3 F4 B4  ·
```

观察 GPU 0 的执行顺序：

$$
F_1{\rightarrow} F_2{\rightarrow} B_1 {\rightarrow} F_3{\rightarrow} B_2 {\rightarrow} F_4{\rightarrow} B_3{\rightarrow} B_4
$$

此时，GPU 0 保存 Activation 的数量变化为：

|操作|保存的 Activation|显存占用|
|---|---|---:|
|F1|1|1 GB|
|F2|1、2|2 GB|
|B1|2|1 GB|
|F3|2、3|2 GB|
|B2|3|1 GB|
|F4|3、4|2 GB|
|B3|4|1 GB|
|B4|无|0 GB|

峰值显存从 4 GB 降到了 2 GB。而且，如果后面还有源源不断的 Mini-batch 输入，这个峰值也不会继续增长。对于一个具有 $P$ 个 Stage、$M$ 个批次的简单流水线，在不考虑重计算时：

|调度方式|单个 Stage 的最大<br>Activation 存储量级|
|---|---|
|AFAB|$O(M)$|
|1F1B|$O(P)$，假设 $M\geq P$|

这里需要注意，上述两个有限批次的例子都花费了 10 个时间单位。1F1B 的优势之一是减少同时存活的 Activation 数量。原始 PipeDream 还通过持续注入 Mini-batch，避免每次参数更新都排空流水线。从本质上讲，1F1B 是一种对计算任务的调度算法。

## 2. Weight Stashing（权重暂存）

假设初始参数为 $\theta_0$，每次 Backward 结束后立即更新一次参数。

| 时间  | 操作  | 当前参数                            |
| --- | --- | ------------------------------- |
| 1   | F1  | $\theta_0$                    |
| 2   | F2  | $\theta_0$                    |
| 4   | B1  | $\theta_0\rightarrow\theta_1$ |
| 5   | F3  | $\theta_1$                    |
| 6   | B2  | $\theta_1\rightarrow\theta_2$ |
| 7   | F4  | $\theta_2$                    |
| 8   | B3  | $\theta_2\rightarrow\theta_3$ |

请特别注意第二个 Mini-batch。

它的 Forward 使用的是：

$$
\theta_0
$$

然而，等到它执行 Backward 时，模型参数已经变成了：

$$
\theta_1
$$

这合理吗？我们从反向传播的数学原理来看。

### 为什么 Forward 和 Backward 必须使用相同的参数？

假设我们有一个简单的两层神经网络，为了方便推导，暂时忽略激活函数。

$$
h=W_1x
$$

$$
\hat y=W_2h
$$

损失函数为：

$$
L=\frac12\|\hat y-y\|^2
$$

根据链式法则：

$$
\frac{\partial L}{\partial W_2} =(\hat y-y)h^T
$$

$$
\frac{\partial L}{\partial W_1} =W_2^T(\hat y-y)x^T
$$

假设前向传播使用的是旧参数：

$$
W_1^{(0)},W_2^{(0)}
$$

那么：

$$
\hat y^{(0)}=W_2^{(0)}W_1^{(0)}x
$$

正确的梯度应该是：

$$
\boxed{ \frac{\partial L}{\partial W_1} = (W_2^{(0)})^T(\hat y^{(0)}-y)x^T }
$$

然而，在反向传播开始之前，$W_2$ 已经被更新为 $W_2^{(1)}$。如果直接使用当前参数进行反向传播，我们得到的是：

$$
\boxed{ \tilde g= (W_2^{(1)})^T(\hat y^{(0)}-y)x^T }
$$

注意这里的版本差异。预测结果来自旧参数，而链式法则中的权重却来自新参数。我们实际上将两个不同计算过程的信息混在了一起。

反向传播所依赖的计算图与实际使用的参数已经不一致了。

### PipeDream 的解决方案

既然参数会在 Forward 和 Backward 之间发生变化，那么我们能否将 Forward 使用的参数版本保存下来？

这便是 Weight Stashing。

| 时间 | 操作 | 使用版本 | 当前最新版本 |
| --- | --- | --- | --- |
| t1 | F1 | θ₀ | θ₀ |
| t2 | F2 | θ₀ | θ₀ |
| t3 | B1 | θ₀ | θ₁ |
| t4 | F3 | θ₁ | θ₁ |
| t5 | B2 | θ₀ | θ₂ |
| t6 | F4 | θ₂ | θ₂ |
| t7 | B3 | θ₁ | θ₃ |

对于每一个 Mini-batch：

1. Forward 时记录当前使用的权重版本。
2. Backward 时读取对应版本的权重。
3. 利用该版本计算梯度。
4. 将梯度应用到最新版本的参数上。
5. 当旧版本不再被任何批次需要时，释放它。

可以用下面的伪代码表示：

```python
# Forward
saved_weights[batch_id] = current_weights.copy()
output = forward(x, saved_weights[batch_id])

# Backward
weights = saved_weights[batch_id]
grad = backward(output_grad, weights)

# Update
current_weights -= lr * grad

# Release
del saved_weights[batch_id]
```

实际实现中，使用相同版本的批次可以共享权重副本。

这个设计非常像数据库中的 **MVCC（Multi-Version Concurrency Control，多版本并发控制）**。不同的计算任务可以访问不同版本的数据，从而减少等待，同时维持各自所需的一致性。不过，它也有代价，即额外的权重存储开销。

## 3. Vertical Sync，跨阶段的版本怎么对齐？

Weight Stashing 保证了同一个阶段内，同一批次的前向和反向使用相同版本。那不同阶段之间呢？

回到原文图 8，沿着蓝色的数字 5 走一遍。第 5 个批次进入第一台机器时，只有第 1 个批次完成了反向传播。等它走到第二台机器，第 2 个批次也已经更新了那里的权重。越靠近输出端，已完成的更新越多。

为了和论文的公式对齐，下面把四个阶段从 1 编到 4。$W_j^{(k)}$ 表示第 $j$ 个阶段完成 $k$ 次更新后的权重。表中每个版本都同时用于这个批次的前向和反向。

| 阶段 | 仅权重暂存 | 加上垂直同步 |
| :---: | :---: | :---: |
| 1 | $W_1^{(1)}$ | $W_1^{(1)}$ |
| 2 | $W_2^{(2)}$ | $W_2^{(1)}$ |
| 3 | $W_3^{(3)}$ | $W_3^{(1)}$ |
| 4 | $W_4^{(4)}$ | $W_4^{(1)}$ |

只做权重暂存，第 5 个批次实际走过的模型就是

$$
\tilde\theta=\bigl(W_1^{(1)},W_2^{(2)},W_3^{(3)},W_4^{(4)}\bigr).
$$

这个混合参数向量本身可以定义一个有效的梯度，但它未必对应某一次同步更新后的完整模型。

**Vertical Sync（垂直同步）** 让批次在进入流水线时带上输入阶段的版本号。后面的阶段收到第 5 个批次，看到它带着版本号 1，就都去读各自的第 1 版权重。

作者在[预印本第 3.4 节及脚注 4](https://arxiv.org/pdf/1806.03377#page=8)里提到，Vertical Sync 在他们的实验中收益很小，每个阶段还要额外保存元数据，所以 PipeDream 默认只开启 Weight Stashing。

## 4. Gradient Staleness，算对了的梯度还管用吗？

请再看一眼 $B_2$。我们用 $\theta_0$ 算出了梯度，更新的却是 $\theta_1$。即使开了 Vertical Sync，让每个阶段都读同一版旧参数，这个问题仍然存在。

### 从数学上理解延迟梯度

为了方便分析，先假设所有参数的延迟都是 $\tau$ 步。这里的 $t$ 数的是参数更新次数。标准梯度下降根据当前位置的梯度决定下一步的移动方向。

$$
\theta_{t+1}=\theta_t-\eta\nabla L(\theta_t)
$$

引入梯度延迟后，更新公式变为

$$
\boxed{\theta_{t+1}=\theta_t-\eta\nabla L(\theta_{t-\tau})}
$$

| 延迟 $\tau$ | 梯度的计算位置 | 更新的起点 |
| ---: | :---: | :---: |
| 0 | $\theta_t$ | $\theta_t$ |
| 1 | $\theta_{t-1}$ | $\theta_t$ |
| 2 | $\theta_{t-2}$ | $\theta_t$ |
| 3 | $\theta_{t-3}$ | $\theta_t$ |

这就好比你在开车，但是挡风玻璃显示的是三秒钟之前的路况。即使你对三秒钟之前的路况判断完全正确，也不代表你现在应该按照那个方向转动方向盘。

### 一个非常简单的数学实验

还记得我们之前讨论动力系统时使用的二次函数吗？

$$
L(x)=\frac{1}{2}x^2,\qquad L'(x)=x,\qquad x^*=0
$$

假设初始位置为 $x_0=10$，学习率为 $\eta=1$。

**没有延迟时**，一步就可以到达最优解。

$$
x_{t+1}=x_t-x_t=0
$$

**延迟一步时**，假设初始历史状态为 $x_{-1}=x_0=10$，更新变成了

$$
x_{t+1}=x_t-x_{t-1}.
$$

| $t$ | 当前值 $x_t$ | 梯度 $x_{t-1}$ | 新值 $x_{t+1}$ |
| ---: | ---: | ---: | ---: |
| 0 | $10$ | $10$ | $0$ |
| 1 | $0$ | $10$ | $-10$ |
| 2 | $-10$ | $0$ | $-10$ |
| 3 | $-10$ | $-10$ | $0$ |
| 4 | $0$ | $-10$ | $10$ |
| 5 | $10$ | $0$ | $10$ |
| 6 | $10$ | $10$ | $0$ |

请看 $t=1$ 这一行。我们明明已经走到了最优点 $0$，手里拿到的梯度却还是 $10$。于是又走了一步，走到了 $-10$。

$$
\underbrace{10,\,0,\,-10,\,-10,\,0,\,10}_{\text{一个周期}},\;10,\,0,\,\ldots
$$

走到第 6 步，$(x_5,x_6)=(10,10)$，跟初始状态 $(x_{-1},x_0)$ 完全一样。接下来的六步也会一模一样。

**仅仅引入一步延迟，就让一个原本可以一步收敛的优化算法变成了持续振荡的动力系统。**

## 5. 延迟怎样改变学习率的稳定区间？

继续用上面的二次函数。这次保留学习率 $\eta$，看看它取什么值时，迭代能从任意初始历史收敛到零。

### 无延迟

每一步都把 $x_t$ 乘上同一个系数。

$$
x_{t+1}=(1-\eta)x_t
$$

因此收敛条件为

$$
\lvert 1-\eta\rvert<1
\quad\Longleftrightarrow\quad
\boxed{0<\eta<2}.
$$

### 一步延迟

此时 $x_{t+1}=x_t-\eta x_{t-1}$ 是一个二阶线性差分方程。将它写成矩阵形式，

$$
\begin{bmatrix}
x_{t+1}\\ x_t
\end{bmatrix}
=
\underbrace{\begin{bmatrix}
1 & -\eta\\
1 & 0
\end{bmatrix}}_{A}
\begin{bmatrix}
x_t\\ x_{t-1}
\end{bmatrix}.
$$

系统渐近稳定，当且仅当矩阵 $A$ 的全部特征值都在单位圆内。特征方程和它的两个根分别为

$$
\begin{aligned}
\lambda^2-\lambda+\eta &= 0,\\
\lambda_{1,2} &= \frac{1\pm\sqrt{1-4\eta}}{2}.
\end{aligned}
$$

- 当 $0<\eta\leq 1/4$ 时，两个实根都在 $(0,1)$ 内。
- 当 $\eta>1/4$ 时，两个根互为共轭，乘积为 $\eta$，所以模长都是 $\sqrt{\eta}$。要让它们落在单位圆内，就需要 $\eta<1$。

合起来，正学习率的稳定区间变为

$$
\boxed{0<\eta<1}.
$$

仅仅引入一步延迟，就使稳定区间缩小了一半。刚才实验里选的 $\eta=1$ 恰好落在边界上。两个特征根是 $e^{\pm i\pi/3}$，六次方都等于 1。这就解释了为什么恰好是六步一个周期。

### 推广到任意固定延迟

固定一个非负整数 $\tau$，考虑

$$
x_{t+1}=x_t-\eta x_{t-\tau}.
$$

代入 $x_t=\lambda^t$，得到特征方程

$$
\lambda^{\tau+1}-\lambda^\tau+\eta=0.
$$

学习率从一个很小的正数开始增大，特征根什么时候第一次碰到单位圆？令 $\lambda=e^{i\varphi}$，其中 $0<\varphi<2\pi$。将特征方程换个写法，

$$
\begin{aligned}
\eta
&=\lambda^\tau(1-\lambda)\\
&=2\sin\frac{\varphi}{2}\,
e^{i\left((\tau+\frac12)\varphi-\frac{\pi}{2}\right)}.
\end{aligned}
$$

因为 $\eta$ 是正实数，指数项的相位必须是 $2\pi$ 的整数倍。离 $1$ 最近的交点对应 $\varphi=\pi/(2\tau+1)$ 及其共轭角。代回去，就得到这个一维二次问题的稳定区间。

$$
\boxed{0<\eta<2\sin\left(\frac{\pi}{4\tau+2}\right)}
$$

| 梯度延迟 $\tau$ | 稳定上界 $\eta_{\max}$（近似值） |
| ---: | ---: |
| 0 | 2.000 |
| 1 | 1.000 |
| 2 | 0.618 |
| 3 | 0.445 |
| 4 | 0.347 |
| 8 | 0.185 |
| 16 | 0.095 |
| 32 | 0.048 |

当 $\tau$ 足够大时，利用 $\sin u\sim u$（$u\to 0$），可得

$$
\eta_{\max}\sim\frac{\pi}{2\tau+1}\sim\frac{\pi}{2\tau}.
$$

也就是说，在这个简化模型里，延迟大致翻一倍，允许稳定收敛的学习率上界就大致减半。

> 这段推导只适用于上面的一维二次函数和固定延迟。PipeDream 原文没有给出一般深度神经网络的这个收敛界。有关特征根落在单位圆上的条件，可以参考 [At Stability’s Edge，附录 B](https://arxiv.org/pdf/1909.12340#page=13)。

## 6. PipeDream 如何处理梯度延迟？

回到 PipeDream。它通过流水线调度限制同时在途的批次数量，让梯度延迟落在一个可以预期的范围内。

假设有 $n$ 个阶段，$\theta_t=(W_1^{(t)},\ldots,W_n^{(t)})$。用 $L_t$ 表示本次更新对应的批次损失。根据[原文第 3.4 节](https://arxiv.org/pdf/1806.03377#page=8)，在理想的直线流水线中，仅使用 Weight Stashing 时，第 $j$ 个阶段读到的权重比当前版本落后 $n-j$ 步。记实际参与计算的参数向量为 $\tilde\theta_t$，则

$$
\begin{aligned}
\tilde\theta_t
&=\bigl(W_1^{(t-n+1)},W_2^{(t-n+2)},\ldots,W_n^{(t)}\bigr),\\
\theta_{t+1}
&=\theta_t-\eta\nabla L_t(\tilde\theta_t).
\end{aligned}
$$

还是看四个阶段的例子。令 $t=4$，就能对上刚才图 8 里的第 5 个批次。

| 阶段 | 一般形式 | $t=4$ 时 | 延迟步数 |
| :---: | :---: | :---: | ---: |
| 1 | $W_1^{(t-3)}$ | $W_1^{(1)}$ | 3 |
| 2 | $W_2^{(t-2)}$ | $W_2^{(2)}$ | 2 |
| 3 | $W_3^{(t-1)}$ | $W_3^{(3)}$ | 1 |
| 4 | $W_4^{(t)}$ | $W_4^{(4)}$ | 0 |

越靠近输入层，梯度要走越长的路才能返回，延迟也就越大。如果进一步开启 Vertical Sync，所有阶段都用输入阶段看到的那个历史版本，更新公式变为

$$
\boxed{\theta_{t+1}=\theta_t-\eta\nabla L_t(\theta_{t-n+1})}.
$$

这时，原本延迟为零的输出阶段也要使用三步之前的权重。**各阶段的版本对齐了，梯度仍然有延迟。**

如果希望进一步缓解延迟带来的影响，可以考虑降低学习率、减少流水线深度，或者限制在途批次数量。还有一种办法是用同步流水线，在同一轮的所有 micro-batch 完成反向传播之后再统一更新参数。

这里很容易把两件事混在一起。**1F1B 决定前向和反向的执行顺序，优化器决定什么时候更新参数。** 如果采用梯度累积，在整轮训练迭代结束后统一更新，依然可以用 1F1B 调度，同时保持同步 SGD 的更新语义。

## 7. GPU 忙起来了，训练就一定更快吗？

把前面几个问题串起来，再看第二个批次。

- 为了少让 GPU 0 等待，我们提前做了 $F_2$。等梯度传回来，1F1B 又让我们尽早做 $B_2$，及时释放激活。
- 第一个批次抢先更新了参数。Weight Stashing 让 $B_2$ 还能读到 $F_2$ 用过的权重。如果还想让不同阶段用同一版参数，可以再开 Vertical Sync。
- 算出的梯度要更新最新的权重。它还管不管用，取决于梯度回来之前，模型已经走了多远。

最后，我认为 PipeDream 这篇论文最值得思考的地方，可以用下面这个公式概括。先固定一个目标精度，记达到它所需的迭代次数为 $N$，每次迭代的平均耗时为 $\bar T_{\mathrm{iter}}$。

$$
\boxed{
T_{\mathrm{train}}
=\underbrace{\bar T_{\mathrm{iter}}}_{\text{系统效率}}
\times\underbrace{N}_{\text{统计效率}}
}
$$

流水线并行可以降低平均每次迭代所需的时间，但梯度延迟又可能增加达到目标精度所需的迭代次数。

假设每次迭代处理的数据量不变，一个系统每秒能处理两倍的数据，却需要三倍的迭代次数才能达到相同的精度。算下来，训练时间是原来的 $3/2$，反而多花了 50%。

这就是 MLSys 中一个很核心的研究问题，系统效率（System Efficiency）与统计效率（Statistical Efficiency）之间的权衡。看完 GPU 利用率、吞吐量和 FLOPS，我还想问一句，**把模型训练到同样的精度，到底用了多久？**

<style>
  .prose .katex svg { height: inherit; max-width: none; }
  .prose .paper-figure__open { position: static; display: block; margin: .6rem auto 0; }
  @media (max-width: 520px) {
    .article-page-shell .prose table :is(th, td) { min-width: 0; padding: .3rem .4rem; }
    .article-page-shell .prose pre { padding: .85rem .5rem; font-size: clamp(.76rem, 3.7vw, .96rem); }
  }
  @media (max-width: 350px) {
    .prose .katex-display { font-size: .85rem; }
    .article-page-shell .prose table :is(th, td) { padding-inline: .25rem; }
  }
</style>
