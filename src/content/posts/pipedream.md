---
title: "重读 PipeDream：从 1F1B 到梯度延迟"
description: "同样跑完四个批次，为什么换一下前向和反向的顺序，激活显存就能从 4 GB 降到 2 GB？沿着第二个批次的梯度往回走，看看流水线调度如何影响权重版本和学习率的稳定区间。"
publishedAt: "2026-12-14T12:27:49-06:00"
category: Paper Reading
categories: []
tags: [MLSys, Pipeline Parallelism, Distributed Training]
language: zh-CN
draft: false
showCitation: true
cardImage: https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120650-5fe2d1b7791c.png
cardImageFit: contain
publisherRevision: cc86a3f6-a935-44aa-81c1-5a4c4f126ac7
---

**SOSP 2019** · [PipeDream: Generalized Pipeline Parallelism for DNN Training](https://www.microsoft.com/en-us/research/publication/pipedream-generalized-pipeline-parallelism-for-dnn-training/)

本文的图号和章节号沿用 2018 年的预印本 [PipeDream: Fast and Efficient Pipeline Parallel DNN Training](https://arxiv.org/pdf/1806.03377)。这篇也是我的 [Large Scale Machine Learning 系列读书笔记](https://www.haibinlaiblog.top/posts/large-scale-machine-learning-reading-list/)之一。

从优化的角度讲，流水线并行（Pipeline Parallelism，PP）这个 idea 其实并不难想。学 CPU 五级流水线时，我们就知道，第一条指令进入下一个阶段，前一个阶段就可以去处理第二条指令了。

把一个四层神经网络切成两半，放到两张 GPU 上。GPU 0 算完前两层，把结果发给 GPU 1。趁着 GPU 1 算后两层，GPU 0 当然可以去处理下一批数据。

问题在于，**训练还得往回走一趟**。等第二个批次的梯度回到 GPU 0，第一个批次可能已经更新了权重。这时候，反向传播到底该用哪一版权重？

## 为什么要做流水线并行？

早期做大规模训练，经常讨论的是数据并行（Data Parallelism，DP）和参数服务器（Parameter Server）。每张卡都有一份完整的模型，各自拿一部分数据来算，再同步梯度。只要计算量相对于通信量足够大，DP 就很好用。

PipeDream 的作者观察到了两个趋势。

- **模型越来越大。** 需要同步的参数越多，每轮梯度聚合的通信量就越大。
- **GPU 算得越来越快。** 同样的计算用时变短，原来能被计算盖住的通信开销就暴露出来了。

[预印本的引言](https://arxiv.org/pdf/1806.03377#page=1)提到，VGG-16 在特定配置下的通信开销最高占到了训练时间的 **85%**。即便优化 AllReduce，把能提前发送的梯度分桶传输，最后一部分通信仍可能让 GPU 等待。

<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem;align-items:start">
  <figure data-paper-figure>
    <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/pipedream/figure-2-data-parallelism-141294fcb363.png" alt="四台机器各自保存完整的神经网络，参数同步在相邻两轮计算之间留下空隙">
    <figcaption>原文图 2 · 数据并行。黑色区间是参数同步造成的等待。</figcaption>
  </figure>
  <figure data-paper-figure>
    <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/pipedream/figure-4-pipeline-parallelism-c25760d1c9a3.png" alt="神经网络按层划分给四台机器，相邻阶段在后台传递激活和梯度">
    <figcaption>原文图 4 · 流水线并行。黑色区间与其他批次的计算重叠。</figcaption>
  </figure>
</div>

再看模型并行（Model Parallelism，MP）。把模型按层切开放到不同的 GPU 上，确实能减少单卡需要存放的参数。但如果一次只跑一个批次，前面的卡算完了，就只能等后面的卡把梯度传回来。看看下面这张图，四张卡里，同一时刻只有一张在干活。

<figure data-paper-figure>
  <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120709-7f5ff91c1299.png" alt="传统按层模型并行的时间线中，同一批次的蓝色前向块和绿色反向块依次经过四台机器">
  <figcaption>原文图 3 · 蓝色表示前向，绿色表示反向，数字是批次编号，斜线区域是空闲时间。</figcaption>
</figure>

如果把不同批次交错起来，第一张卡就能利用这段时间继续往前算。再往后看，进入稳态以后，同一列里四台机器都在忙。

<figure data-paper-figure>
  <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120650-5fe2d1b7791c.png" alt="PipeDream 预热后四台机器交错执行不同批次的前向和反向传播，稳态中空闲区域消失">
  <figcaption>原文图 8 · 从左侧的预热到右侧的稳态。沿着数字 5 走一遍，后面还会用到这张图。</figcaption>
</figure>

当然，PP 很看工作量。如果每一段只算了一会儿，就要把一大块激活发给下一张卡，通信反而会成为瓶颈。这也是为什么切模型时，既要看各段的计算是否均衡，也要看切口处要传多少数据。

我觉得大模型训练里有个挺有意思的现象。拿 PP 2、TP 8、DP 64 举例，两个流水线阶段，每个阶段用 8 张卡做张量并行（Tensor Parallelism，TP）。整个任务用了 1,024 张卡，但一份模型只跨了 16 张卡，剩下的规模来自 64 个数据并行副本。所以，研究一个训练引擎怎么切模型、怎么排流水线，很多问题在十几张卡上就能看出来。放大到整个集群，还得看副本之间的通信。

论文还用到了 BSP（Bulk Synchronous Parallel）模型。之前我在 [PRAM、BSP 和 logP 模型](https://www.haibinlaiblog.top/posts/pram-bsp-logp-model/)里也讨论过它。

我认为理解 PipeDream 最好的方式，就是沿着作者设计系统时遇到的问题，一步步推下去。

1. **1F1B** 怎么让 GPU 忙起来，同时少存一些激活？
2. **Weight Stashing** 不同批次交错执行，反向传播应该读哪一版权重？
3. **Gradient Staleness** 即使梯度算对了，用它来更新现在的参数还合适吗？

前两个主要是计算机系统问题，第三个就进入了数学优化的范畴。

## 1. 1F1B 到底省了什么？

还是从刚才那个四层网络出发。我们把它划分成两个阶段（Stage），GPU 0 负责前两层，GPU 1 负责后两层。

```text
            Forward →
Input → [L1, L2] → [L3, L4] → Loss
          GPU 0      GPU 1
            ← Backward
```

现在有四个 mini-batch，分别记为 1、2、3、4。用 $F_i$ 表示第 $i$ 个批次在当前阶段的前向传播，用 $B_i$ 表示反向传播。假设每个阶段的一次前向或反向都需要一个时间单位，暂时忽略通信和参数更新的耗时。时间线里用小圆点表示空闲。

### 最朴素的模型并行

先看头两个批次。第一个批次跑完前向和反向，第二个批次再进来。

```text
t      1  2  3  4  5  6  7  8
GPU 0 F1  .  . B1 F2  .  . B2
GPU 1  . F1 B1  .  . F2 B2  .
```

每张 GPU 有一半的时间都在等另一张 GPU。这些空闲的时间段就是流水线气泡（Pipeline Bubble）。照这个排法，跑完四个批次需要 16 个时间单位。

那么，当 GPU 1 正在处理第一个批次时，为什么不让 GPU 0 直接开始处理第二个批次？

### 先做完所有前向，再做反向

```text
t      1  2  3  4  5  6  7  8  9 10
GPU 0 F1 F2 F3 F4  .  . B4 B3 B2 B1
GPU 1  . F1 F2 F3 F4 B4 B3 B2 B1  .
```

这种调度通常称为 **All Forward All Backward（AFAB）**。[GPipe](https://arxiv.org/abs/1811.06965) 采用了类似的调度，只是它把一个 mini-batch 切成多个 micro-batch，累积完梯度再统一更新。这里先只比较计算顺序。

每张卡做了 4 次前向、4 次反向，一共忙了 8 个时间单位。四个批次用 10 个时间单位就跑完了，理想利用率从 50% 提高到了 80%。

但这里又出现了一个问题。反向传播需要用到前向传播时保存的中间结果，也就是激活（Activations）。假设每个批次在 GPU 0 上留下 1 GB 激活。等 GPU 0 做完 $F_4$，它手里已经攒了 4 GB，要等到第 7 个时间单位执行 $B_4$，才能释放第一份。

如果一口气做 128 次前向呢？在不做重计算的情况下，光是激活就要占 128 GB 显存。

既然做一次反向就能释放一份激活，为什么不早点做？

### 一次前向，一次反向

PipeDream 用的是 **1F1B（One Forward One Backward）**。流水线预热之后，每个阶段交替执行一次前向和一次反向。

```text
t      1  2  3  4  5  6  7  8  9 10
GPU 0 F1 F2  . B1 F3 B2 F4 B3  . B4
GPU 1  . F1 B1 F2 B2 F3 B3 F4 B4  .
```

沿着 GPU 0 这一行看，$F_2$ 做完，GPU 0 等了一个时间单位。第 4 个时间单位，来自 GPU 1 的梯度已经到了，它就先做 $B_1$，腾出显存，再做 $F_3$。

| 时间 | 操作 | 保留的批次 | 激活显存 |
| ---: | :---: | :--- | ---: |
| 1 | $F_1$ | 1 | 1 GB |
| 2 | $F_2$ | 1、2 | 2 GB |
| 4 | $B_1$ | 2 | 1 GB |
| 5 | $F_3$ | 2、3 | 2 GB |
| 6 | $B_2$ | 3 | 1 GB |
| 7 | $F_4$ | 3、4 | 2 GB |
| 8 | $B_3$ | 4 | 1 GB |
| 10 | $B_4$ | 无 | 0 GB |

**两个排法都花了 10 个时间单位，GPU 0 的激活峰值却从 4 GB 降到了 2 GB。** 即使后面还有源源不断的批次进来，这个峰值也不会继续增长。

对于有 $P$ 个阶段、$M$ 个批次的简单流水线，假设 $M\ge P$，每个批次在同一阶段占用的激活显存固定，且不做重计算，可以比较最吃显存的输入阶段。

| 调度方式 | 激活份数上界 | 本例峰值 |
| :--- | :---: | ---: |
| AFAB | $O(M)$ | 4 GB |
| 1F1B | $O(P)$ | 2 GB |

这里只算了激活。原始 PipeDream 还会持续注入新的批次，避免每次更新参数都排空流水线。这就引出了另一笔显存开销。

## 2. Weight Stashing，反向传播该用哪一版权重？

假设 GPU 0 的初始参数是 $\theta_0$，每次反向传播结束后立即更新一次参数。这里的下标表示已经完成的更新次数，和时间线上的时刻是两回事。

请特别注意第二个批次。

- 第 2 个时间单位，$F_2$ 用的是 $\theta_0$。
- 第 4 个时间单位，$B_1$ 结束，权重从 $\theta_0$ 更新到 $\theta_1$。
- 第 6 个时间单位，轮到 $B_2$。此时最新的权重已经是 $\theta_1$。

直接拿 $\theta_1$ 来算 $B_2$，会有什么问题？

### 从链式法则看版本不一致

把 GPU 0 上的两层拿出来看。为了方便推导，暂时忽略激活函数，给这个两层网络配一个平方损失。

$$
h=W_1x,\qquad \hat y=W_2h
$$

$$
L=\frac{1}{2}\lVert\hat y-y\rVert_2^2
$$

根据链式法则，

$$
\begin{aligned}
\frac{\partial L}{\partial W_2}
  &= (\hat y-y)h^\top, \\
\frac{\partial L}{\partial W_1}
  &= W_2^\top(\hat y-y)x^\top.
\end{aligned}
$$

假设前向传播用的是第 0 版参数，那么预测值为

$$
\hat y^{(0)}=W_2^{(0)}W_1^{(0)}x.
$$

令 $e^{(0)}=\hat y^{(0)}-y$。我们把第一层权重的正确梯度 $g$ 和直接读取最新权重算出来的 $\tilde g$ 摆在一起。

$$
\begin{aligned}
g &= \bigl(W_2^{(0)}\bigr)^\top e^{(0)}x^\top, \\
\tilde g &= \bigl(W_2^{(1)}\bigr)^\top e^{(0)}x^\top.
\end{aligned}
$$

差别就在 $W_2$ 的上标。预测误差来自旧参数，反向传播经过第二层时却乘了新权重的转置。这样一来，我们把两次不同计算的信息混在了一起，$\tilde g$ 一般就不等于这次前向传播对应的梯度了。

### 把前向用过的权重留到反向

既然权重会在前向和反向之间发生变化，能不能把前向用过的版本先存下来？这就是 **Weight Stashing（权重暂存）**。

再看 GPU 0。表中“计算用的版本”指这一次前向或反向读取的权重，“最新版本”指这次操作结束时的权重。

| 时间 | 操作 | 计算版本 | 最新版本 |
| ---: | :---: | :---: | :---: |
| 1 | $F_1$ | $\theta_0$ | $\theta_0$ |
| 2 | $F_2$ | $\theta_0$ | $\theta_0$ |
| 4 | $B_1$ | $\theta_0$ | $\theta_1$ |
| 5 | $F_3$ | $\theta_1$ | $\theta_1$ |
| 6 | $B_2$ | $\theta_0$ | $\theta_2$ |
| 7 | $F_4$ | $\theta_2$ | $\theta_2$ |
| 8 | $B_3$ | $\theta_1$ | $\theta_3$ |
| 10 | $B_4$ | $\theta_2$ | $\theta_4$ |

第 6 个时间单位最有意思。$B_2$ 读回 $F_2$ 用过的 $\theta_0$，用它计算梯度 $g_2$，再把这个梯度用到当时最新的 $\theta_1$ 上。

$$
\theta_2=\theta_1-\eta g_2
$$

用伪代码表示，大致是这样。这里 $y$ 是当前阶段的输出，$dy$ 是后一个阶段传回的梯度。

```python
# Forward
weights = current_weights.copy()
y, act = forward(x, weights)
saved[batch_id] = (weights, act)

# Backward
weights, act = saved.pop(batch_id)
grad = backward(dy, act, weights)

# Update
current_weights -= lr * grad
```

实际实现中，使用同一版本的批次可以共享权重副本。比如 $F_1$ 和 $F_2$ 都读了 $\theta_0$，只要等 $B_1$ 和 $B_2$ 都用完，就可以释放这一版了。

这个设计让我想到了数据库里的 **MVCC（Multi-Version Concurrency Control，多版本并发控制）**。不同任务可以读各自需要的版本，少等一会儿，代价就是要多存几版权重。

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
