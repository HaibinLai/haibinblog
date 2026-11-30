---
title: 9/4 的矩阵乘法，数据到底要搬多少？
slug: matrix-nine-fourths-io-pebble-lab
description: 逐节读 OpenAI 的 9/4 上界证明，说明它怎样导出递归矩阵乘法，再推导这种算法的 word-I/O 量级，并用红蓝 Pebble 实验观察数据搬运。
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

我之前写过两篇矩阵乘法 I/O 的研究笔记：[从经典下界开始的探索](../matrix-multiplication-io-complexity-research-notes/)和[两个受限问题的论文草稿](../matrix-io-from-notes-to-papers/)。这篇接着问一个不同的问题：**把接近 $9/4$ 的算术算法落实为递归计算图后，它的 I/O 复杂度是什么？** 先按 [OpenAI 上界论文的 PDF 原文](https://github.com/openai/math/blob/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026/paper.pdf)弄清算法从哪里来，再亲手搬一次数据，最后推导 word-I/O。

## 1. 上界论文到底怎样得到矩阵乘法算法

先把两件事分开：论文第 3–4 节给出**显式的张量退化构造**，第 5 节据此证明指数上界；第 5 节末尾再从指数上界抽取**某个有限秩分解**，才得到递归矩阵乘法程序。前者是证明中的比较工具，后者才是在矩阵上重复执行的算法。论文没有给出那个有限分解的具体边长、系数表或可运行代码。[原文定理 1.1 及其证明](https://github.com/openai/math/blob/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026/paper.pdf)的量词是“对每个固定 $\varepsilon>0$，存在一个算法”，并不指定一台实际机器上好用的基例。

### 1.1 把乘法写成张量，转而约束所有 character

论文第 2 节把 $n\times n$ 乘法写成三线性张量

$$
T_n=\sum_{i,j,k=1}^{n}x_{ij}y_{jk}z_{ki},\qquad
\nu=\inf_{n\ge2}\log_n R(T_n).
$$

$R(T_n)$ 是精确张量秩，也就是一个双线性算法需要的标量乘法数。证明并不直接搜索 $T_n$ 的秩分解。它研究一种对直和可加、对张量积可乘、对 restriction 单调的数值不变量 $\lambda$，称为 *tensor character*。关键的 [Lemma 2.2 与附录 A](https://github.com/openai/math/blob/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026/paper.pdf)说：如果 $k<d^\nu$，就能找到一个 character 使 $\lambda(T_d)\ge k$。所以，只要能对**每个** character 都证明 $\lambda(T_d)\le d^{9/4}$，就能倒推出 $\nu\le9/4$。这里寻找 character 的步骤使用紧性和不动点论证，是之后“存在但没有系数表”的一个来源。

附录 A 还解释了检测引理的“存在”从哪里来：先看所有满足 $\lambda(T_ds)\ge k\lambda(s)$ 的归一化状态。如果这个集合为空，有限个约束会导出一个带固定辅助张量 $D$ 的比较 $D+ks\ge D+T_ds$；反复放大后与 $k<d^\nu$ 冲突。于是状态集合非空，再用 Schauder–Tychonoff 不动点论证取得一个可乘的状态，即所需 character。这里确实有非构造性的存在性步骤。

论文还使用 *degeneration*：给三个张量腿上的变量赋权，只保留替换后最低次数的项。第 2 节 Lemma 2.3 用张量幂和多点插值证明：若 $A$ 退化到 $B$，那么 $\lambda(A)\ge\lambda(B)$。这允许先设计可检查的代数构造，再把它们转成 character 的不等式；插值发生在**证明单调性**时，不是最终矩阵乘法程序每层必做的操作。

### 1.2 显式构造一：把共用输入腿的扇区分开

[第 3 节 Proposition 3.1](https://github.com/openai/math/blob/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026/paper.pdf)处理 $A=\sum_{h=1}^{s}A_h$：各块共用第一条腿 $X$，但在另外两条腿上占据彼此分离、编号匹配的空间。它从 $5s$ 个 $A$ 的直和出发，用 $5s$ 次单位根构成有限 Fourier 筛，先令候选编号满足

$$
u-v+2(g-h)=0.
$$

再给三条腿上的变量赋权，使所有幸存项的总权重恰为 $(g-h)^2$；最低权重迫使 $g=h$，Fourier 条件便进一步迫使 $u=v$。留下的是

$$
A^{\oplus 5s}\ \rightsquigarrow\
\bigoplus_{h=1}^{s}\bigl(A_h\otimes B_X(s)\bigr).
$$

右侧有 $s$ 个真正独立的块，每块还有一个长度 $s$ 的点积因子；这两个 $s$ 不能误乘成 $s^2$ 个独立块。对张量幂中各类块的固定频率词计数，再用 Stirling 公式，Corollary 3.2 得到带熵因子 $e^{p_XH(q)}$ 的 character 不等式。这个因子是后面关键的增益。

### 1.3 显式构造二：多项式乘法的凹性与三分支

第 4 节选择容易分析的多项式乘法张量

$$
C(a,b)=\sum_{i=0}^{a-1}\sum_{j=0}^{b-1}x_i y_j z_{i+j},
\qquad R(C(a,b))=a+b-1.
$$

对 $\lambda$ 的三个腿做六种置换，定义 $P(a,b)=\bigl(\prod_{\pi\in S_3}\lambda_\pi(C(a,b))\bigr)^{1/(6t)}$，其中 $t=(p_X+p_Y+p_Z)/3$。论文的式 (4.5) 给出 $P(1,b)=b$ 与 $P(a,b)\le(a+b-1)^{1/t}$。[Lemma 4.1](https://github.com/openai/math/blob/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026/paper.pdf)把 $C(a,b)\otimes B_X(2)$ 中的第二输入空间分成行列式 $D=uw-vs$ 的核与商。乘以任意第一输入都保留这个过滤结构；赋权去掉非对角块后，留下共用第一条腿的 $C(a,b+1)$ 和 $C(a,b-1)$。套上前面的熵不等式，优化两块的比例，得到离散凹性

$$
2P(a,b)\ge P(a,b+1)+P(a,b-1).
$$

[Lemma 4.2 和原文 Figure 1](https://github.com/openai/math/blob/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026/paper.pdf)则把 $C(a,3h+a-1)$ 的两个输入/输出坐标按左、中、右三个扇区切开。赋权留下三个匹配块：左右是 $C(a,h)$，中间交换了第二、三条腿并反转了第一腿的基。六种置换的几何平均消掉这种差异，再用均匀分布的熵增益得到

$$
P(a,3h+a-1)\ge3P(a,h).
$$

注意，这两条式子约束的是**张量 character 的轮廓**，不是 cache 命中率，也不是一段实际矩阵乘法的循环顺序。

### 1.4 从 $9/4$ 的证明，取出真正递归的程序

第 5 节 Lemma 5.1 把凹性、三分支与 $P(1,b)=b$ 接起来，推出 $P(a,a)\ge a^{4/3}$。与上界 $P(a,a)\le(2a-1)^{1/t}$ 比较，令 $a\to\infty$，得到 $t\le3/4$。又因为 $\lambda(T_d)=d^{3t}$，所有 character 都满足 $\lambda(T_d)\le d^{9/4}$；第 2 节的检测引理于是给出 $\nu\le9/4$。

现在才到算法：给定 $\varepsilon>0$，先取 $0<\delta<\min(\varepsilon,3/4)$。**按照 $\nu$ 的定义**，存在一个固定整数 $u\ge2$ 与一个 $T_u$ 的精确秩分解，长度取 $r=R(T_u)<u^{9/4+\delta}<u^3$。它的系数一经选定，就可以在任意大小的方块矩阵上重复使用：编码左右输入，递归做 $r$ 次方块乘法，再解码输出。这就是论文末尾的递归式 $S(N)\le rS(N/u)+C_{u,r}(N/u)^2$，以及 $O_\varepsilon(N^{9/4+\varepsilon})$ 的算术上界。论文 Remark 5.2 还说明可选择代数数系数；这仍没有给出可直接下载的 $u,r,U,V,W$。我下面分析的 I/O 对象，准确说就是**这样一个固定但未显式列出的精确秩分解所生成的递归图**。

![从 OpenAI 的张量证明到实际递归程序，再到 I/O 账本的两条流程](./assets/matrix-nine-fourths-proof-to-io.svg)

## 2. 先做一次 $2\times2$ 乘法：乘法免费，搬运收费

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

## 3. 从一条边界走向多层存储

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

## 4. 固定递归算法的 I/O 公式从哪里来

回到第 1 节末尾的那个有限精确分解。设 $U,V,W$ 是它的三组编码和解码系数；把 $N\times N$ 输入切成 $u\times u$ 个边长 $N/u$ 的块，一次递归层严格遵循

$$
L_\ell=\sum_{a,b}U_{\ell,ab}A_{ab},\qquad
R_\ell=\sum_{c,d}V_{\ell,cd}B_{cd},\qquad
C_{ij}=\sum_{\ell=1}^{r}W_{ij,\ell}(L_\ell R_\ell).
$$

这里 $L_\ell,R_\ell$ 都是边长 $N/u$ 的矩阵，$L_\ell R_\ell$ 是第 $\ell$ 个递归子乘法；单独的 $U,V,W$ 只描述**有限基例**，OpenAI 的 PDF 没有把它们印出来。

把它写成伪代码，运行时只重复以下几步；第 1 节那些 character 和 Fourier 构造并不在这个循环里：

```text
Multiply(A, B, N):
  如果 N 已能放入快存储：在快存储中算出 AB，写回
  否则：
    将 A、B 各切成 u × u 个方块
    对 ℓ = 1,...,r：
      按 U、V 形成 Lℓ、Rℓ
      Pℓ = Multiply(Lℓ, Rℓ, N/u)
    按 W 将 P1,...,Pr 线性合成 C 的 u × u 个方块
    返回 C
```

对这个**固定方案**定义 $\alpha=\log_u r$。采用二级红蓝 Pebble 的 word 模型：快存储放 $M$ 个域元素，慢存储不限；输入初始在慢存储，输出最终写回，每次搬一个域元素计一次；系数当作可免费引用的程序常数。下面先构造一条合法调度，所以得到的是**上界**。

取 $b=\Theta(\sqrt M)$，常数选得足够小，让边长 $b$ 的两个输入、一个输出以及少量工作空间都能驻留快存储。在 $N>b$ 的每个节点，逐个生成 $L_\ell,R_\ell$ 并写到慢存储，递归求乘积，再按 $W$ 把结果累加到输出块。因为 $u,r$ 对给定 $\varepsilon$ 是常数，单节点编码、解码与临时矩阵的读写合计至多 $c_{U,V,W}N^2$ 个 word。一个驻留叶子只读入输入并写回输出，花 $O(b^2)$ 个 word。于是，在 $N$ 为 $u$ 的幂且 $N>b$ 时，

$$
Q(N,M)\le rQ(N/u,M)+c_{U,V,W}N^2,
\qquad Q(b,M)=O(b^2).
$$

在递归树第 $j$ 层有 $r^j$ 个边长 $n/u^j$ 的节点；若 $\alpha=\log_u r>2$，每层搬运至多 $c n^2(r/u^2)^j$。到 $L\approx\log_u(n/b)$ 层为止，几何级数由底层主导，底层有 $r^L\asymp(n/b)^\alpha$ 个叶子。叶子搬运量是 $(n/b)^\alpha b^2=n^\alpha b^{2-\alpha}$；代入 $b=\Theta(\sqrt M)$，得到

$$
Q(n,M)=O_{U,V,W}\!\left(n^2+\frac{n^\alpha}{M^{\alpha/2-1}}\right),
\qquad 2<\alpha<3.
$$

![在 b 约等于平方根 M 处切断递归树的 I/O 上界示意](./assets/matrix-nine-fourths-io-recursion-cut.svg)

[查看原尺寸图](../../images/matrix-nine-fourths-io/recursion-cut.svg)。

如果 $M\gtrsim n^2$，可以一次装下问题，I/O 是 $\Theta(n^2)$；上面取 $M\lesssim n^2$。若 $r=u^2$，几何比率等于 1，这条物化调度的递推会出现 $n^2\log(n/b)$；本文展示的非平凡公式取 $\alpha>2$。输入输出本身还给出 $\Omega(n^2)$ 的平凡下界。

比较难的是**非平凡下界**：证明别的执行顺序也不能搬得更少。[Scott 2015 年博士论文第 3 章定理 6–7](https://escholarship.org/content/qt69z7c7jf/qt69z7c7jf_noSplash_ee19150f99ee8d2599cbd8ecebfad14f.pdf)针对递归矩阵乘法的计算图证明下界，允许编码的线性组合被多个子乘法复用；但其模型要求每层的子乘法互异、分块数有统一常数界，且不重算中间节点。对符合这些条件、每层都采用同一个 $u\times u$、$r$ 次子乘法基例的方形递归图，它给出 $\Omega(n^\alpha/M^{\alpha/2-1})$，加上输入输出项，与上面的调度上界匹配。这个 $\Theta$ 是**指定递归图和不重算模型内**的结论；它不是所有矩阵乘法程序的通用 I/O 下界。论文第 3.2 节也说明了方形递归情形的上界紧性。

如果只从 OpenAI 的上界得到“对每个固定 $\varepsilon>0$，存在某个 $\alpha<9/4+\varepsilon$ 的有限方案”，则可以写出一个**存在性**的 word-I/O 上界：

$$
Q_\varepsilon(n,M)=O_\varepsilon\!\left(n^2+
\frac{n^{9/4+\varepsilon}}{M^{1/8+\varepsilon/2}}\right),\qquad M\lesssim n^2.
$$

这里用到了 $M\lesssim n^2$，因为 $n/\sqrt M\gtrsim1$ 时，$\alpha<9/4+\varepsilon$ 才允许把指数放宽为 $9/4+\varepsilon$。若恰好 $\alpha=2$，上面出现的 $n^2\log(n/b)$ 也能由这一点正指数的余量吸收。这不是“每个 $9/4$ 算法都有这个 I/O”，更不是原论文单独证明的 I/O 定理；它是**先选择一个由原文保证存在的固定秩分解，再给它安排调度**所推出的推论。$O_\varepsilon$ 的常数、基础边长 $u$ 和系数表都可能随 $\varepsilon$ 剧烈变化。下面可以拖动 $n$ 和 $M$，看看**把这些隐藏常数全部设成 1** 后公式长什么样；这张图故意不作为算法性能预测。

<iframe data-matrix-io src="../../interactive/matrix-io/?mode=curve" title="调整矩阵边长和快存储容量，对比三种算术指数的归一化 I/O 表达式" loading="lazy" style="display:block;width:100%;height:375px;border:1px solid #e4dad8;border-radius:12px;background:#faf8f5"></iframe>

[单独打开渐近曲线](../../interactive/matrix-io/?mode=curve)。图中 $\alpha=2.30$ 只是一个接近 $9/4$ 的示意固定指数，不对应已实现、可竞争的有限算法。

## 5. 为什么显式构造没有立刻变成实用的低 I/O 算法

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

## 6. word-I/O 之外，还有什么没解决

| 问题 | 目前能说什么 | 仍缺什么 |
|---|---|---|
| 不允许重算的固定方形递归图 | Scott 的已有定理与调度上界匹配 | 对 Pass 的每个具体计算图仍须检查条件；OpenAI 的有限系数表尚未给出 |
| 允许重算 | [Strassen 有专门的紧下界证明](https://arxiv.org/abs/1605.02224) | 不能直接迁移到任意接近 $9/4$ 的方案 |
| 系数也占存储 | 可分别分析预存表与按需生成的调度 | 生成时间、压缩表示与真实缓存代价 |
| bit-I/O | 固定有理方案可建立有条件的位宽和传输上界 | 一般性的匹配位通信下界；地址与控制位的成本 |
| 多层真实机器 | 可以按一条执行轨迹逐边数传输 | cache line、预取、并行复制与硬件测量 |

我现在的判断是：$Q=O(n^2+n^\alpha/M^{\alpha/2-1})$ 是一个很好的**基线**，但不是“$9/4$ 矩阵乘法的 I/O 问题已经解决”。它回答的是某个固定递归图、某种 word 模型里的问题。真正值得继续做的，是让**计算图、系数生成、重算规则、位宽和有限容量**进入同一个模型，再找出能证明、也能执行的结论。

### 原论文与延伸阅读

- [OpenAI, *An Upper Bound of 9/4 for the Matrix Multiplication Exponent* (2026，13 页 PDF)](https://github.com/openai/math/blob/main/preprints/Matrix-Multiplication-Nine-Fourths-October-2-2026/paper.pdf)。
- [OpenAI, *The matrix multiplication exponent is nine fourths* (2026，预印本)](https://github.com/openai/math/blob/main/preprints/The-matrix-multiplication-exponent-is-nine-fourths-November-24-2026/paper.pdf)。
- [Rafael Pass, *Matrix Multiplication from Polynomial Packings* (2026)](https://arxiv.org/abs/2610.28627)。
- [Hong and Kung, *The Red–Blue Pebble Game* (1981)](https://www.cs.rochester.edu/~cding/Teaching/573Spring2005/ur_only/HongKungSTOC81.pdf)。
- [Jacob N. Scott, *An I/O-Complexity Lower Bound for All Recursive Matrix Multiplication Algorithms by Path-Routing* (2015，博士论文)](https://escholarship.org/content/qt69z7c7jf/qt69z7c7jf_noSplash_ee19150f99ee8d2599cbd8ecebfad14f.pdf)。
- [Bilardi and De Stefani, *The I/O complexity of Strassen's matrix multiplication with recomputation* (2016)](https://arxiv.org/abs/1605.02224)。
