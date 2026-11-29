---
title: 9/4 的矩阵乘法，数据到底要搬多少？
slug: matrix-nine-fourths-io-pebble-lab
description: 从红蓝 Pebble 的数据搬运实验出发，推导固定递归算法的 I/O 量级，再看 Pass 显式构造的系数、容量与天文常数。
publishedAt: 2026-11-29T12:00:00Z
updatedAt: 2026-11-29T12:00:00Z
category: Research
tags:
  - Matrix Multiplication
  - I/O Complexity
  - Algorithms
draft: false
hideFromHome: true
---

2026 年 10 月，[OpenAI 给出矩阵乘法算术指数的 $9/4$ 上界](https://github.com/openai/math/tree/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026)。严格地说：对每个固定的 $\varepsilon>0$，存在使用 $O_\varepsilon(n^{9/4+\varepsilon})$ 次算术运算的算法；不能直接读成一台机器在有限 $n$ 上运行 $O(n^{2.25})$ 步。11 月 24 日，[OpenAI 又发布了声称匹配下界的预印本](https://github.com/openai/math/blob/main/preprints/The-matrix-multiplication-exponent-is-nine-fourths-November-24-2026/paper.pdf)。本文只按预印本陈述这个算术结论；它无论如何都没有自动回答 **I/O：计算时需要在存储层级之间搬运多少数据？**

我之前写过两篇矩阵乘法 I/O 的研究笔记：[从经典下界开始的探索](../matrix-multiplication-io-complexity-research-notes/)和[两个受限问题的论文草稿](../matrix-io-from-notes-to-papers/)。这篇接着问一个不同的问题：**把接近 $9/4$ 的算术算法落实为递归计算图后，它的 I/O 复杂度是什么？** 我先让读者亲手搬一次数据，再给公式、已有定理和目前尚未解决的部分。

## 1. 先做一次 $2\times2$ 乘法：乘法免费，搬运收费

考虑

$$
A=\begin{pmatrix}1&2\\3&4\end{pmatrix},\quad
B=\begin{pmatrix}2&1\\1&3\end{pmatrix},\quad
AB=\begin{pmatrix}4&7\\10&15\end{pmatrix}.
$$

下面是一个简化的 [Hong–Kung 红蓝 Pebble 模型](https://www.cs.rochester.edu/~cding/Teaching/573Spring2005/ur_only/HongKungSTOC81.pdf)。蓝色代表慢存储里的值，红色代表快存储里的值。做 $A_{ik}B_{kj}$ 时，两个输入和目标部分和 $C_{ij}$ 都要在快存储中。一次读入或一次写回各算一个 word-I/O；算术本身不计入 $Q$。三个数就位后，乘法会自动执行；一个数的所有用途结束后也会自动归还。你只需要决定哪些数先装入、哪些仍有用的数要提前移出。尝试把容量改成 3、4、5 个 word，换不同的驻留顺序。

<iframe data-matrix-io src="../../interactive/matrix-io/?mode=game" title="红蓝 Pebble 数据搬运实验：拖拽 A、B、C，自动完成 2×2 矩阵乘法并计数 I/O" loading="lazy" style="display:block;width:100%;height:800px;border:1px solid #e4dad8;border-radius:12px;background:#faf8f5"></iframe>

[单独打开搬运实验](../../interactive/matrix-io/?mode=game)。手机上可以点击方块装入，再点击快存储方块或“移出”；桌面也可以拖拽。乘法和无后续用途的方块归还由程序自动完成，你仍然决定**数据搬运的轨迹**。它不声称找到该容量下的最优调度，更不是 $n$ 增大时的下界证明。

有两个容易忽略的计数细节。其一，$C_{ij}$ 第一次在快存储中置零，不必从慢存储读取；部分和以后若被逐出，写回算一次，重新载入又算一次。其二，$C_{ij}$ 的两项都算完后会自动写到慢存储。于是即使算术步骤完全相同，数据驻留与逐出顺序也会改变 $Q$。

在这个实例里，8 个不同的输入**位置**至少各读一次、4 个输出至少各写一次，所以有一个很容易验证的 $Q\ge12$ 基线。把容量设为 7，实验中可以安排一条恰好达到 12 的轨迹；再缩到 4，观察自己为了保留 $C$ 的部分和必须怎样取舍。小容量是否还必须额外搬运，需要继续分析执行顺序，不能只靠端点计数。

## 2. 从一条边界走向多层存储

真实系统的存储不是简单的“快”和“慢”。L1、L2、DRAM 之间各有容量和数据传输边界。为了看清区别，下面的第二个实验固定做 **$16\times16$ 经典乘法的 4096 次标量乘积**，只改循环顺序和两级 cache 容量。它采用明确的模拟规则：包含式 LRU、word 传输、脏部分和 write-back。图上 $Q_{12}$ 和 $Q_{2D}$ 分别数两条物理边的流量。

![L1、L2、DRAM 三层存储，各有独立的数据传输边界](./assets/matrix-nine-fourths-io-memory-hierarchy.svg)

[查看原尺寸图](../../images/matrix-nine-fourths-io/memory-hierarchy.svg)。

<iframe data-matrix-io src="../../interactive/matrix-io/?mode=hierarchy" title="多层 cache 矩阵乘法实验：调整 L1/L2 容量、循环顺序并观察传输" loading="lazy" style="display:block;width:100%;height:570px;border:1px solid #e4dad8;border-radius:12px;background:#faf8f5"></iframe>

[单独打开多层实验](../../interactive/matrix-io/?mode=hierarchy)。可以先让 L1 很小、L2 较大，分别运行 $i\to j\to k$、$i\to k\to j$ 和 $4\times4$ 分块。可以逐次推进、一次推进 64 次，也可以拖动进度条直接比较某个时刻。三者得到相同的 $C$，但 L1 与 L2 上的轨迹不同。这个例子只模拟一种确定性缓存策略；真实 CPU/GPU 的 cache line、预取、写分配、共享缓存和片上存储，都需要另建模型。

在默认的 $M_1=24,M_2=192$ words 下，把 4096 次乘法和最后的输出写回全部跑完，模拟器给出：

| 顺序 | L1 ↔ L2 | L2 ↔ DRAM |
|---|---:|---:|
| $i\to j\to k$ | 8448 | 4608 |
| $i\to k\to j$ | 12288 | 4608 |
| $4\times4$ 分块 | 6912 | 1536 |

这是这个 LRU 模型的**执行轨迹计数**，可以在上面逐步复现。它说明“某种顺序减少 I/O”必须同时说明你数的是哪一条边；不能把这三个数字搬去代表真实硬件测量。

这里还有一个证明上的陷阱。**实际轨迹在不同物理边上的传输可以逐边相加；但若两个独立下界都约束同一条边上的不同通信义务，就不能不加分析地把它们相加。** 同一次传输可能同时满足两种义务。我在[前一篇笔记](../matrix-io-from-notes-to-papers/)中专门讨论过这类重叠。

## 3. 固定递归算法的公式从哪里来

先固定一个真正的有限双线性恒等式：用 $r$ 个子乘法完成一个 $u\times u$ 矩阵乘法。设 $U,V,W$ 是三组编码和解码系数；一次递归层大致做

$$
L_\ell=\sum_{a,b}U_{\ell,ab}A_{ab},\qquad
R_\ell=\sum_{c,d}V_{\ell,cd}B_{cd},\qquad
C_{ij}=\sum_{\ell=1}^{r}W_{ij,\ell}(L_\ell R_\ell).
$$

对这个**固定方案**定义 $\alpha=\log_u r$。假定每个系数是一个可免费引用的程序常数，快存储可放 $M$ 个域元素，输入从慢存储读入，输出最终写回。取 $b\asymp\sqrt M$，让边长 $b$ 的子问题完整驻留快存储。递归树在这里有约 $(n/b)^\alpha$ 个子问题，每个驻留子问题的边界只需 $O(b^2)$ 次搬运。上层每个节点的线性编码和解码也只扫描常数次块数据；当 $2<\alpha<3$ 时，逐层相加仍是同一量级。因此有一个可执行的上界：

$$
Q(n,M)=O_{U,V,W}\!\left(n^2+\frac{n^\alpha}{M^{\alpha/2-1}}\right),
\qquad 2<\alpha<3.
$$

![在 b 约等于平方根 M 处切断递归树的 I/O 上界示意](./assets/matrix-nine-fourths-io-recursion-cut.svg)

[查看原尺寸图](../../images/matrix-nine-fourths-io/recursion-cut.svg)。

这一步的**上界**并不难：选定一个调度，数清它搬了多少 word 即可。比较难的是**下界**：证明任何合法调度都不能更少。这里已有强结果。[Scott 2015 年论文第 3 章定理 6–7](https://escholarship.org/content/qt69z7c7jf/qt69z7c7jf_noSplash_ee19150f99ee8d2599cbd8ecebfad14f.pdf)对固定规模的递归矩阵乘法计算图，在子乘法互异、每层分块数为常数、**不重算中间节点**等条件下给出同阶 I/O 下界。所以在这些条件下，上式是该计算图的 $\Theta$ 量级。它不是所有矩阵乘法程序的通用下界。

如果只从 OpenAI 的上界得到“对每个固定 $\varepsilon>0$，存在某个 $\alpha<9/4+\varepsilon$ 的有限方案”，则可以写出一个**存在性**的 word-I/O 上界：

$$
Q_\varepsilon(n,M)=O_\varepsilon\!\left(n^2+
\frac{n^{9/4+\varepsilon}}{M^{1/8+\varepsilon/2}}\right),\qquad M\lesssim n^2.
$$

注意 $O_\varepsilon$ 的常数、基础边长 $u$ 和系数表都可能随 $\varepsilon$ 剧烈变化。下面可以拖动 $n$ 和 $M$，看看**把这些隐藏常数全部设成 1** 后公式长什么样；这张图故意不作为算法性能预测。

<iframe data-matrix-io src="../../interactive/matrix-io/?mode=curve" title="调整矩阵边长和快存储容量，对比三种算术指数的归一化 I/O 表达式" loading="lazy" style="display:block;width:100%;height:375px;border:1px solid #e4dad8;border-radius:12px;background:#faf8f5"></iframe>

[单独打开渐近曲线](../../interactive/matrix-io/?mode=curve)。图中 $\alpha=2.30$ 只是一个接近 $9/4$ 的示意固定指数，不对应已实现、可竞争的有限算法。

## 4. 为什么显式构造没有立刻变成实用的低 I/O 算法

[Pass 的构造性论文](https://arxiv.org/abs/2610.28627)把多项式 packing、递归组合和精确化接起来，给出了从抽象上界走向有限方案的规则。研究 I/O 时，不能只留最后的 $r$：还得问每一轮的线性组合怎样算、哪些输出根本无人读取、系数从哪里来、巨大有理数在机器上占多少位。

把关键的精确化步骤写出来会更清楚。设 $k$ 轮近似 packing 的基础边长是 $v_k$，固定一个形式参数值时使用至多 $E_k$ 个标量乘法，输出关于参数的次数由 $D_k$ 控制。[Pass 附录 A.3 的张量化与插值](https://arxiv.org/pdf/2610.28627)允许再取 $h$ 份张量，在 $P=hD_k+1$ 个非零有理参数点求值并插值常数项，从而得到一个**精确**有限方案，其边长与乘法数上界满足

$$
V=v_k^h,\qquad R\le P E_k^h,\qquad P=hD_k+1.
$$

这也告诉我们 I/O 账本必须跨过哪些步骤：每个参数点都要执行编码、末端点乘与解码，然后把 $V^2$ 个结果贡献到最终插值。若一次固定参数点的线性阶段最多搬运 $C$ 个 word，按分离式物化调度递归，有一条保守递推

$$
Q_0=3,\qquad
Q_j\le E_kQ_{j-1}+(C+4E_k)v_k^{2(j-1)},\qquad
Q_{\mathrm{seed}}\le P\bigl(Q_h+3V^2+1\bigr).
$$

这里的 $3V^2$ 是每个参数点把结果与慢存储中的插值累加矩阵合并的宽松费用。递推证明的是**某一条执行顺序的上界**；$R$ 也只是这套构造的乘法数上界，不能直接当成最小张量秩去套 Scott 的匹配下界。系数表若预存，读取要计入 $C$；若按需生成，还要单独数生成时间和所需工作空间。完整模型与计数见[研究短稿](../../research/matrix-io/nine_fourths_io-draft.pdf)。

我针对这个构造尝试了逐层计数、稀疏行按需生成、裁剪不用的末端输出和点乘、改变轴顺序，以及用部分输出的 Strassen 点乘替代末端经典乘法。对一组**目标算术指数为 $5/2$，而非极限 $9/4$** 的认证参数 $(c,d,k,h)=(12,710,813,2390)$，在 $M=2^{293}$ 个抽象 word 的快存储下得到保守证书

$$
Q_{\mathrm{seed}}<2^{3{,}035{,}558{,}030}\quad\text{words}.
$$

这个数字看起来荒谬，正是需要展示它的原因：**它是指定程序的宽松上界，不是最优 I/O；而且 $M=2^{293}$ words 本身也不是实际机器的容量。** $9/4$ 的渐近指数没有保证这个显式参数在有限规模上有用。最小参数的完整一轮甚至仍对应约 $9.09\times10^{16}$ 个指定标量乘法节点，远超过相同边长的经典乘法；这只是该执行图的工作计数，不是最小张量秩。

把一个任意精度有理数算作一个 word 也很强。以 [Pass Lemma 3.4](https://arxiv.org/pdf/2610.28627) 中的一个右插值系数为例，取参数 $\eta=2^s$，它可写为

$$
\beta_{1,0}(0;2^s)=
\frac{\prod_{m=1}^{w-1}(1+2^s m)}{2^{s(w-1)}(w-1)!}.
$$

分子为奇数，因而约分不会消去分母里的 $2^{s(w-1)}$。**仅这个特定表示里的一个系数**就至少需要约 $s(w-1)$ 个分母 bit；在上面的认证参数中，$w$ 自身已有 5,397 个二进制位。这解释了为什么我又单独追踪有理数位宽和 bit-I/O。它不意味着任何等价算法都必须搬运这么多位，更不是通用 bit-I/O 下界。

目前的代码能按索引查询局部系数，并在真实 $w=8$ 的单轮中核对一些目标坐标的精确 Laurent 多项式。它还**没有**物化整个最终 seed，也没有完成全部张量系数恒等式的独立核验。因此博客可以报告这些可复核的局部结果，不能把它们写成一个已经跑通的大规模矩阵乘法实现。

## 5. word-I/O 之外，还有什么没解决

| 问题 | 目前能说什么 | 仍缺什么 |
|---|---|---|
| 不允许重算的固定递归图 | Scott 的已有定理与调度上界匹配 | 对 Pass 的每个具体计算图仍须检查条件 |
| 允许重算 | [Strassen 有专门的紧下界证明](https://arxiv.org/abs/1605.02224) | 不能直接迁移到任意接近 $9/4$ 的方案 |
| 系数也占存储 | 可分别分析预存表与按需生成的调度 | 生成时间、压缩表示与真实缓存代价 |
| bit-I/O | 固定有理方案可建立有条件的位宽和传输上界 | 一般性的匹配位通信下界；地址与控制位的成本 |
| 多层真实机器 | 可以按一条执行轨迹逐边数传输 | cache line、预取、并行复制与硬件测量 |

我现在的判断是：$Q=O(n^2+n^\alpha/M^{\alpha/2-1})$ 是一个很好的**基线**，但不是“$9/4$ 矩阵乘法的 I/O 问题已经解决”。它回答的是某个固定递归图、某种 word 模型里的问题。真正值得继续做的，是让**计算图、系数生成、重算规则、位宽和有限容量**进入同一个模型，再找出能证明、也能执行的结论。

### 原论文与延伸阅读

- [OpenAI, *An Upper Bound of 9/4 for the Matrix Multiplication Exponent* (2026)](https://github.com/openai/math/tree/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026)。
- [OpenAI, *The matrix multiplication exponent is nine fourths* (2026，预印本)](https://github.com/openai/math/blob/main/preprints/The-matrix-multiplication-exponent-is-nine-fourths-November-24-2026/paper.pdf)。
- [Rafael Pass, *Matrix Multiplication from Polynomial Packings* (2026)](https://arxiv.org/abs/2610.28627)。
- [Hong and Kung, *The Red–Blue Pebble Game* (1981)](https://www.cs.rochester.edu/~cding/Teaching/573Spring2005/ur_only/HongKungSTOC81.pdf)。
- [Jacob Scott, *An I/O-Complexity Lower Bound for All Recursive Matrix Multiplication Algorithms by Path-Routing* (2015)](https://escholarship.org/content/qt69z7c7jf/qt69z7c7jf_noSplash_ee19150f99ee8d2599cbd8ecebfad14f.pdf)。
- [Bilardi and De Stefani, *The I/O complexity of Strassen's matrix multiplication with recomputation* (2016)](https://arxiv.org/abs/1605.02224)。
