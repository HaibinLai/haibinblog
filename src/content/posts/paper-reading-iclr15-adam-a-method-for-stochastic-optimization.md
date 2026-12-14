---
title: 重读 Adam
description: 梯度相差 100 倍，为什么 Adam 第一步几乎走得一样远？从动量、二阶矩和偏差修正推到更新公式，再用 MNIST 和一个凸优化反例检验直觉。
publishedAt: 2026-12-14
updatedAt: 2026-12-14
category: Paper Reading
categories: []
tags:
  - AI
  - ML
language: zh-CN
draft: false
showCitation: true
cardImage: https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/hparam-bias-correction-f5ea82313a85.png
---

[Adam: A Method for Stochastic Optimization](https://arxiv.org/pdf/1412.6980)

ICLR15 · Diederik P. Kingma, Jimmy Lei Ba

机器学习系列文章 https://www.haibinlaiblog.top/posts/large-scale-machine-learning-reading-list/
复现代码仓库： https://github.com/HaibinLai/large-scale-ml-reproduce 


这篇博客里，我们将回顾Adam这篇文章，重新思考这个非常经典的优化器。

首先，什么是优化器？从数学上讲，优化器是一种求解最优化问题的迭代算法。它是一种映射：接收当前的信息，产生下一时刻的参数和状态。假设我们有一个环境/空间，我们在这个空间中的一个初始位置，而我们的目标像走迷宫一样走到一个目标位置。我们可以瞪眼法直接求得答案，又或者，一步步行走迭代走到终点。后者就是优化器/优化算法的发挥地。

优化空间可以是离散的也可以是连续的。对于连续优化问题，根据算法所利用的导数信息的阶数，我们可以将优化算法大致分为以下几类。

1. 零阶优化算法（Zeroth-order Optimization）
    仅利用目标函数的函数值进行优化，无须直接获取其导数信息。典型的算法包括随机搜索、Nelder-Mead 算法等。
2. 一阶优化算法（First-order Optimization）
    利用目标函数的一阶导数信息，即梯度（Gradient），确定参数的更新方向与步幅。最经典的一阶优化算法是梯度下降法（Gradient Descent），其基本思想是沿着目标函数的负梯度方向更新参数，从而逐步减小目标函数值。
3. 二阶及高阶优化算法（Second-order and Higher-order Optimization）
    在一阶导数的基础上，进一步利用目标函数的二阶乃至更高阶导数信息。以牛顿法（Newton's Method）为例，它利用由二阶偏导数组成的 Hessian 矩阵来刻画目标函数的局部曲率，从而更精确地确定参数的更新方向与步幅。然而，显式计算、存储和处理 Hessian 矩阵通常需要较高的计算与存储开销，这也限制了此类方法在大规模深度学习中的应用。

本文的主角 Adam是一种一阶优化算法。那么，Adam 与之前的最朴素的梯度下降法究竟有什么区别？它又是如何从有限的梯度信息中，构造出更加有效的参数更新策略的？

## Adam之前：SGD

这篇文章在产生时，主流的优化算法主要是带动量和权重衰减的 SGD。比如经典的AlexNet，paper里用的batchsize 128 + momentum动量 0.9（让更新方向沿着历史方向持续前进，抑制来回震荡，在平坦方向上加速）。

SGD通过在样本里随机采样来估计真实的梯度，从而一步步梯度下降寻找最优值。

为了让读者同步之前的知识，我们先科普在深度学习优化器的“动量”和“权重衰减”的思想。


### 动量

朴素的 SGD 在每次迭代时，仅利用当前的梯度信息来更新参数。然而，历史梯度同样蕴含着关于目标函数的信息，我们能否将这些信息也利用起来？

Momentum 的灵感来源于物理学中的动量。想象一颗沿着山坡滚落的小球，它在运动过程中会不断积累速度。因此，它下一时刻的运动方向既取决于当前位置的坡度，也受到此前运动状态的影响。从本质上讲，Momentum 为优化器引入了记忆机制，使其能够从历史梯度中提取较为稳定的下降趋势。


![paste-20261206-223655](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-223655-3c4da914c429.png)

在梯度方向较为一致的维度上，历史梯度相互累积，使更新方向更加稳定。在梯度方向频繁变化的维度上，历史梯度相互抵消，从而抑制参数更新过程中的震荡。

（PS：关于动量，学界也研发了很多种玩法，除了我们这里的标准动量外，还有Nesterover动量等，这里用了Tian的large sclae ML课件进行展示）

![paste-20261206-223854](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-223854-b66f5d52bc75.png)


### 权重衰减

在训练神经网络的过程中，我们通常希望模型在拟合训练数据的同时，也能保持良好的泛化能力。为此，一种常见的做法是限制模型参数的大小，避免权重过度增长。权重衰减的思想非常简单。在每次更新参数时，额外让参数按照一定的比例向零收缩：

$$ \theta_{t+1}=\theta_t-\eta g_t-\eta\lambda\theta_t$$

将其稍作整理：

$$ \boxed{\theta_{t+1}=(1-\eta\lambda)\theta_t-\eta g_t} $$

其中，$\lambda$ 为权重衰减系数，用于控制参数的衰减程度。可以发现，即使当前梯度为零，参数仍然会以一定的比例逐渐衰减。

要理解为什么权重衰减能够改善泛化能力，首先需要思考一个问题：参数的大小与模型的复杂度之间有什么关系？

#### 1. 从函数的角度理解

假设我们有一个简单的线性模型：



$$
 f(x)=w^Tx+b 
$$



现在，对输入 $x$ 施加一个微小的扰动 $\Delta x$，那么模型输出的变化为：



$$
 \begin{aligned} \Delta f &=f(x+\Delta x)-f(x)\\ &=w^T\Delta x \end{aligned} 
$$



根据柯西–施瓦茨不等式：



$$
 \boxed{|\Delta f|\leq \|w\|_2\|\Delta x\|_2} 
$$



这意味着，对于相同大小的输入扰动，权重的范数越大，模型输出可能产生的最大变化就越大。

换句话说，**权重的大小在一定程度上控制了模型对输入变化的敏感程度。**

而训练数据中往往包含噪声。如果模型对这些微小的变化过于敏感，就更容易将噪声也作为规律学习下来，从而产生过拟合。

#### 2. 从模型复杂度的角度理解

假设我们使用一个高阶多项式来拟合数据：



$$
 f(x)=w_0+w_1x+w_2x^2+\cdots+w_nx^n 
$$



当模型具有足够的表达能力时，可能存在许多组参数都能很好地拟合训练数据。

其中，一些解对应的函数相对平滑，而另一些解则可能通过剧烈的局部震荡来拟合训练数据中的噪声。

引入 L2 正则化后：



$$
 \min_\theta \underbrace{L(\theta)}_{\text{拟合训练数据}} + \underbrace{\frac{\lambda}{2}\|\theta\|_2^2}_{\text{限制参数规模}} 
$$



此时，在训练误差相近的情况下，优化算法会倾向于选择参数范数更小的解。

这实际上为模型引入了一种**归纳偏置（Inductive Bias）**，即我们预先偏好某一类解，认为它们更有可能捕捉到数据背后的真实规律。

#### 3. 从神经网络的角度理解

对于一个多层神经网络：



$$
 f(x)=W_n\sigma(W_{n-1}\cdots\sigma(W_1x)) 
$$



假设激活函数为 ReLU，那么可以得到：



$$
 \|f(x_1)-f(x_2)\|_2 \leq \left(\prod_{i=1}^{n}\|W_i\|_2\right) \|x_1-x_2\|_2 
$$



其中，$\|W_i\|_2$ 表示第 $i$ 层权重矩阵的谱范数。

右侧的权重范数乘积给出了网络 **Lipschitz 常数**的一个上界，刻画了网络放大输入扰动的潜在能力。

权重衰减通过抑制权重规模，可以间接限制这一上界，从而有助于提高模型的稳定性。

#### 4. 权重越小，泛化能力就越好吗？

显然也不一定。

如果所有参数都趋近于零，模型也可能失去拟合真实规律的能力。

| 权重衰减系数 | 可能产生的结果          |
| ------ | ---------------- |
| 过小     | 模型容易过拟合，方差较高     |
| 适中     | 在拟合能力与泛化能力之间取得平衡 |
| 过大     | 模型容易欠拟合，偏差较高     |

此外，在包含 Batch Normalization 等归一化结构的现代神经网络中，权重的大小与函数复杂度之间的关系更加微妙，权重衰减还会通过改变有效学习率影响训练过程。


**更本质地讲，权重衰减是一种对模型解空间施加偏好的机制。**

训练数据通常不足以唯一确定一个模型。在众多能够解释训练数据的解中，权重衰减引导优化器倾向于寻找参数范数较小的解。当这种偏好与数据背后的真实规律相契合时，模型就有可能获得更好的泛化能力。

### 权重衰减与 L2 正则化

如果你熟悉 L2 正则化，可能会发现上面的公式似曾相识。

我们在原始损失函数中加入一个 L2 正则项：



$$
 \tilde L(\theta)=L(\theta)+\frac{\lambda}{2}\|\theta\|_2^2 
$$



对其求导：



$$
 \nabla_\theta\tilde L(\theta) =\nabla_\theta L(\theta)+\lambda\theta 
$$



将其代入朴素 SGD 的更新公式：



$$
 \begin{aligned} \theta_{t+1} &=\theta_t-\eta(g_t+\lambda\theta_t)\\ &=(1-\eta\lambda)\theta_t-\eta g_t \end{aligned} 
$$



我们得到了与权重衰减完全相同的更新公式。因此，**对于朴素 SGD 而言，L2 正则化与权重衰减在数学上是等价的。** 然而，当我们引入动量或自适应学习率时，这种等价关系通常便不再成立。这是一个很容易被忽略的细节，也是后来 AdamW 诞生的重要原因。

SGD的所有参数共用一个学习率 $\epsilon$。权重衰减（weight decay） $-0.0005\cdot\epsilon\cdot w_i$ 等价于在损失函数里加一个 L2 正则项，把权重摊平均（比如下表里两个模型假设在训练集上的误差一样（$L=1.0$），$\lambda=0.1$，但是模型A相比模型B，过拟合的几率更低）

|        | 权重          | $\sum w^2$ | 正则项 $\frac{\lambda}{2}\sum w^2$ | 总损失 |
| ------ | ------------- | ---------- |:---------------------------------- | ------ |
| 模型 A | $[1,\,1,\,1]$ | 3          | 0.15                               | 1.15   |
| 模型 B | $[3,\,0,\,0]$ | 9          | 0.45                               | 1.45   |

AlexNet:

$$w_{i+1} = w_i + \underbrace{0.9\,v_i}_{\text{动量}} - \underbrace{0.0005\,\epsilon\,w_i}_{\text{衰减}} - \underbrace{\epsilon\,\text{梯度}}_{\text{学习}}$$


![paste-20261206-214048](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-214048-bfc9b64e79a9.png)

AlexNet 论文里的学习率是初始 0.01，验证误差不再下降时手动除以 10，整个训练降了 3 次。这是靠人盯着验证曲线做的。

![paste-20261206-224038](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-224038-84e759a33e64.png)


## 从 SGD 到自适应学习率

在 Adam 诞生之前，SGD 配合动量与权重衰减已经是深度学习中相当成熟的优化方案。

以 2014 年的 GoogLeNet 为例，论文中对其训练策略有这样一段描述：

> Our training used asynchronous stochastic gradient descent with 0.9 momentum, fixed learning rate schedule (decreasing the learning rate by 4% every 8 epochs). Polyak averaging was used to create the final model used at inference time.

GoogLeNet 采用了异步 SGD，动量系数为 0.9，同时使用了一套预先设定好的学习率调度策略（Learning Rate Schedule），每经过 8 个 Epoch，便将学习率降低 4%。

回到我们最开始对优化器的讨论，每一次参数更新，本质上都需要回答两个问题：
1. 往哪个方向走？
2. 每次走多远？

Momentum 通过引入历史梯度信息，在一定程度上改善了第一个问题。然而，对于第二个问题，我们仍然高度依赖人工经验。并且一个令人头疼的事实是，神经网络的训练往往对学习率极其敏感。学习率过大，Loss 可能会剧烈震荡甚至发散；学习率过小，模型又可能收敛得极其缓慢，在有限的训练预算内无法得到充分的训练。更麻烦的是，合适的学习率还与许多因素相互关联，例如：

- Batch Size 的大小；
- 当前所处的训练阶段（Training Steps）；
- 损失曲面的局部几何性质，例如梯度与曲率；
- 梯度的噪声水平。

这意味着，即便我们已经找到了一组合适的超参数，一旦改变其中的某些训练条件，原本行之有效的学习率也可能不再适用。为了找到合适的学习率，我们往往需要进行多轮实验，甚至网格搜索（Grid Search），其计算成本并不低。

（关于学习率与其他训练参数之间的关系，感兴趣的读者可以参考苏神的这两篇文章：
- [当 Batch Size 增大时，学习率该如何随之变化？](https://kexue.fm/archives/10542)
- [Adam 的 epsilon 如何影响学习率的 Scaling Law？](https://kexue.fm/archives/10563)

除此之外，即便我们找到了一个合适的全局学习率，为什么所有参数都应该使用相同的学习率？在一个高维参数空间中，不同维度上的梯度大小、变化频率以及局部曲率都可能存在巨大的差异。某些维度上的更新步幅可能已经过大，而另一些维度上的更新步幅却仍然过小。我们能否让优化器根据训练过程中所观测到的信息，自适应地为每一个参数调整学习率，从而减少对人工经验的依赖？这便是自适应学习率（Adaptive Learning Rate）**背后的基本思想。

### AdaGrad

AdaGrad 的核心思想非常简单，利用历史梯度平方的累加值来调整每一个参数的有效学习率。



$$
 v_t=v_{t-1}+g_t^2 
$$



$$
 \theta_{t+1}=\theta_t- \frac{\eta}{\sqrt{v_t}+\epsilon}g_t 
$$



其中，平方、开方与除法均为逐元素运算。

对于历史梯度平方累积较大的参数，其有效学习率会逐渐减小；而对于不经常获得非零梯度的参数，则能够保留相对较大的有效学习率。这一特性使得 AdaGrad 在处理稀疏梯度（Sparse Gradients）时表现得尤为出色。

然而，它也存在一个非常明显的问题。由于梯度的平方始终非负，$v_t$ 只增不减，导致有效学习率只降不升。随着训练的进行，学习率可能会衰减到一个极小的数值，使得模型几乎停止学习。

### RMSProp

既然 AdaGrad 的问题出在对历史梯度平方的无限累加上，那么我们能否适当地「遗忘」一部分历史信息？

RMSProp 的解决方案是将累加替换为我们在 Momentum 中已经见过的**指数移动平均（EMA）**。



$$
 v_t=\beta v_{t-1}+(1-\beta)g_t^2 
$$



$$
 \theta_{t+1}=\theta_t- \frac{\eta}{\sqrt{v_t}+\epsilon}g_t 
$$



这样一来，距离当前时刻越远的梯度，其影响便越小。有效学习率也能够随着近期梯度的变化而动态地增大或减小。

这种遗忘机制使得 RMSProp 能够更好地适应在线学习（Online Learning）以及非平稳的优化目标（Non-stationary Objectives）。不过，基础版本的 RMSProp 并没有显式地引入一阶动量，也没有对指数移动平均进行初始化偏差修正。


## Adam

不妨将我们目前讨论过的几种优化算法放在一起观察。

| 优化算法     | 利用的历史信息     | 核心思想          |
| -------- | ----------- | ------------- |
| SGD      | 无           | 利用当前梯度更新参数    |
| Momentum | 梯度的指数移动平均   | 平滑更新方向        |
| AdaGrad  | 梯度平方的历史累加   | 自适应调整各参数的学习率  |
| RMSProp  | 梯度平方的指数移动平均 | 根据近期梯度尺度调整学习率 |

不知道大家有没有发现，Momentum 与 RMSProp 在数学形式上有着非常有趣的相似性。

Momentum 维护的是梯度的指数移动平均：



$$
 m_t=\beta_1m_{t-1}+(1-\beta_1)g_t 
$$



而 RMSProp 维护的是梯度平方的指数移动平均：



$$
 v_t=\beta_2v_{t-1}+(1-\beta_2)g_t^2 
$$



一个记录了梯度的历史方向与大小，另一个记录了梯度的历史尺度。那么，我们能否同时维护这两个统计量，利用前者指导更新方向，利用后者调节更新步幅？

带着这个问题，我们终于可以回到本文的主角——Adam。Kingma 和 Ba 在论文的 Introduction 中明确指出了他们的设计动机：

> Our method is designed to combine the advantages of two recently popular methods: AdaGrad (Duchi et al., 2011), which works well with sparse gradients, and RMSProp (Tieleman & Hinton, 2012), which works well in on-line and non-stationary settings.

作者希望 Adam 能够同时具备 AdaGrad 处理稀疏梯度的能力，以及 RMSProp 适应在线学习与非平稳优化目标的能力。而在论文摘要的第一句话中，作者便高度概括了 Adam 的核心思想：

> We introduce Adam, an algorithm for first-order gradient-based optimization of stochastic objective functions, based on adaptive estimates of lower-order moments.

我们提出了 Adam，一种基于低阶矩自适应估计的、用于随机目标函数优化的一阶梯度优化算法。这里出现了一个非常有意思的统计学概念——**矩（Moment）**。事实上，Adam 的名字正是来源于 **Adaptive Moment Estimation（自适应矩估计）**。那么，什么是矩？为什么对梯度进行矩估计能够帮助我们优化神经网络？以及，前面所提到的 Momentum 和 RMSProp，又与统计学中的矩有着怎样的联系？

接下来，我们将从统计学的角度重新审视 Adam。


## Adam 估计的两个矩

Kingma 和 Ba 在[原论文](https://arxiv.org/pdf/1412.6980)里提到，他们希望兼顾 AdaGrad 处理稀疏梯度的能力，以及 RMSProp 适应在线学习和非平稳目标的能力。他们把这套方法叫作 Adam，名字取自 **Adaptive Moment Estimation（自适应矩估计）**。

### 什么是矩？

随机变量 $X$ 的 $k$ 阶原点矩是 $\mathbb E[X^k]$。先减掉均值再取矩，得到的就是中心矩。我们其实早就见过其中几个。

| 统计量 | 定义 | 常用名称 |
|---|---|---|
| 一阶原点矩 | $\mathbb E[X]$ | 均值 |
| 二阶原点矩 | $\mathbb E[X^2]$ | 均方值 |
| 二阶中心矩 | $\mathbb E[(X-\mathbb E[X])^2]$ | 方差 |

即使把模型参数固定下来，换一批训练样本，算出的梯度也会变。因此我们可以把每个坐标上的梯度看成一个随机变量。Adam 用两个滑动平均跟踪它的一阶和二阶原点矩。

$$
\begin{aligned}
m_t&=\beta_1m_{t-1}+(1-\beta_1)g_t,\\
v_t&=\beta_2v_{t-1}+(1-\beta_2)g_t^2.
\end{aligned}
$$

注意第二行。它估计的是梯度平方的均值。要得到方差，还得减去均值的平方。

$$
\operatorname{Var}(g)=\mathbb E[g^2]-(\mathbb E[g])^2.
$$

### 为什么要除以二阶矩的平方根？

先不用滑动平均，拿三组数算一下普通的算术平均。用 $\overline{g}$ 表示均值，$\sqrt{\overline{g^2}}$ 表示均方根（RMS）。

| 梯度序列 | 均值 | 均方根 | 均值 / 均方根 |
|---|---:|---:|---:|
| $[1,1,1,1]$ | 1 | 1 | 1 |
| $[100,100,100,100]$ | 100 | 100 | 1 |
| $[1,-1,1,-1]$ | 0 | 1 | 0 |

看前两行，梯度放大了 100 倍，均值和均方根也一起放大了 100 倍，比值没变。再看第一行和第三行，每次梯度的绝对值都一样，可一旦方向来回翻转，分子就抵消了。

这就是我理解 Adam 更新公式的方式。分子保留方向，分母提供一个比较的尺度。开平方让分母和分子具有相同的量纲。

但表里两个平均用的是同一组权重，Adam 通常用两个不同的衰减系数。这个细节很重要，稍后我们会看到，实际更新量有时会超过学习率 $\alpha$。

## 偏差修正到底修正了什么？

Adam 把 $m_0$ 和 $v_0$ 都设为零。假设某个坐标第一次收到的梯度是 1，取论文推荐的 $\beta_1=0.9$、$\beta_2=0.999$，那么

$$
m_1=0.1,\qquad v_1=0.001.
$$

两个估计都偏小，除一下会不会刚好抵消？暂时忽略 $\epsilon$，算出来却是

$$
\frac{m_1}{\sqrt{v_1}}=\frac{0.1}{\sqrt{0.001}}\approx3.162.
$$

**分子缩小到了原来的十分之一，分母却只剩下原来的约 3.16%。** 结果是第一步反而走大了。

### 从权重之和看偏差

把 $m_t$ 展开，看看已经观测到的梯度一共占了多少权重。

$$
\begin{aligned}
m_t&=(1-\beta_1)\sum_{i=1}^{t}\beta_1^{t-i}g_i,\\
(1-\beta_1)\sum_{i=1}^{t}\beta_1^{t-i}&=1-\beta_1^t.
\end{aligned}
$$

还差的 $\beta_1^t$ 留给了初始值 0。二阶矩同理。代入默认超参数，差别相当明显。

| 步数 $t$ | 一阶矩的观测权重 $1-\beta_1^t$ | 二阶矩的观测权重 $1-\beta_2^t$ |
|---:|---:|---:|
| 1 | 10.00% | 0.10% |
| 10 | 65.13% | 1.00% |
| 100 | 99.997% | 9.52% |
| 1,000 | ≈100% | 63.23% |
| 5,000 | ≈100% | 99.33% |

到了第 100 步，一阶矩几乎摆脱了零初始化的影响，二阶矩里分给实际观测值的权重却还不到 10%。对于稀疏梯度，我们往往希望用较大的 $\beta_2$ 保留更长的历史，这时初始化的影响也会持续更久。

解决办法就是把已经观测到的权重重新归一化。

$$
\boxed{
\hat m_t=\frac{m_t}{1-\beta_1^t},\qquad
\hat v_t=\frac{v_t}{1-\beta_2^t}
}
$$

为什么叫偏差修正（Bias Correction）？如果这段时间内每一步都有 $\mathbb E[g_i]=\mu$、$\mathbb E[g_i^2]=\nu$，那么

$$
\mathbb E[m_t]=(1-\beta_1^t)\mu,\qquad
\mathbb E[v_t]=(1-\beta_2^t)\nu.
$$

修正之后，两者的期望分别回到 $\mu$ 和 $\nu$。实际训练中梯度分布一直在变，修正只能去掉零初始化带来的影响，历史平均仍可能滞后于当前分布。

## 把 Adam 写成代码

现在可以把论文 Algorithm 1 的最后一步补上了。

$$
\boxed{\theta_t=\theta_{t-1}-\alpha
\frac{\hat m_t}{\sqrt{\hat v_t}+\epsilon}}
$$

回到开头的问题。第一步修正后，$\hat m_1=g_1$，$\hat v_1=g_1^2$。于是每个坐标的位移都是

$$
\Delta\theta_1=-\alpha\frac{g_1}{|g_1|+\epsilon}.
$$

只要 $|g_1|$ 远大于 $\epsilon$，这个式子就近似于 $-\alpha\,\operatorname{sign}(g_1)$。所以梯度为 1 和 100 的两个参数，第一步都大约减去一个 $\alpha$。

下面用一个参数张量写出完整的更新过程。假设每一步都已通过反向传播得到当前梯度，两个状态张量只在训练开始时初始化一次。

```python
import torch

lr, beta1, beta2, eps = 1e-3, 0.9, 0.999, 1e-8

@torch.no_grad()
def adam_step(p, g, m, v, t):
    # t 从 1 开始，m 和 v 保存未修正的滑动平均
    m.mul_(beta1).add_(g, alpha=1 - beta1)
    v.mul_(beta2).addcmul_(g, g, value=1 - beta2)
    m_hat = m / (1 - beta1**t)
    v_hat = v / (1 - beta2**t)
    p.addcdiv_(m_hat, v_hat.sqrt() + eps, value=-lr)

# 用开头的两个梯度验证第一步
p = torch.zeros(2)
m, v = torch.zeros_like(p), torch.zeros_like(p)
adam_step(p, torch.tensor([1.0, 100.0]), m, v, t=1)
print(p)  # tensor([-0.0010, -0.0010])
```

这里有个容易写错的地方。下一轮递推时要用 $m_t$ 和 $v_t$。如果把修正后的值直接写回状态，下一步就会把已经归一化过的历史再修正一遍。

### ε 只用来防止除零吗？

把 $\epsilon$ 和 $\sqrt{\hat v_t}$ 放在一起比较，比单独看默认值 $10^{-8}$ 更有意思。

- 当 $\sqrt{\hat v_t}\gg\epsilon$ 时，更新量近似为 $-\alpha\hat m_t/\sqrt{\hat v_t}$。如果把这个坐标的整段梯度历史乘以同一个正数，分子、分母几乎同比例变化，更新量基本不变。
- 当 $\sqrt{\hat v_t}\ll\epsilon$ 时，更新量近似为 $-(\alpha/\epsilon)\hat m_t$。这个坐标上的更新就很像带偏差修正的动量法。

把开头的梯度换成 $10^{-10}$ 试试。取 $\epsilon=10^{-8}$，第一步的位移大小只有 $\alpha/101$。梯度小到这个量级时，$\epsilon$ 已经直接影响了步幅。

它也给乘在 $\hat m_t$ 前面的系数设了上限。

$$
\alpha_t^{\mathrm{eff}}=\frac{\alpha}{\sqrt{\hat v_t}+\epsilon}
\leq\frac{\alpha}{\epsilon}.
$$

这个上限约束的是系数。**实际位移能不能超过 $\alpha$？** 可以。假设一个坐标很长时间梯度都为零，到第 $t$ 步才第一次出现非零梯度。此时两个偏差修正因子都接近 1，忽略 $\epsilon$ 就有

$$
|\Delta\theta_t|\approx
\alpha\frac{1-\beta_1}{\sqrt{1-\beta_2}}
\approx3.16\alpha.
$$

同样是第一次收到非零梯度，发生在训练第一步和发生在训练很久以后，结果竟然不同。原因就在于修正因子记录的是经过了多少步，之前那些零梯度也算观测值。

同理，接近最优点时，方向反复变化可能使分子减小，但固定学习率的 Adam 并不保证步幅自动降到零。全局学习率调度依然值得单独考虑。关于 batch size 和 $\epsilon$ 的关系，推荐苏剑林的两篇文章《[当 Batch Size 增大时，学习率该如何随之变化？](https://kexue.fm/archives/10542)》和《[Adam 的 epsilon 如何影响学习率的 Scaling Law？](https://kexue.fm/archives/10563)》。


## 原论文的实验怎么读？

论文第 6 节有几组很值得放在一起看的结果。

- **逻辑回归。** 在 MNIST 上，Adam 和带 Nesterov 动量的 SGD 表现接近，二者都快于 AdaGrad。换成 IMDB 的一万维稀疏词袋特征，Adam 和 AdaGrad 的曲线反而更接近，两者都比 SGD 快。
- **MNIST 全连接网络。** 作者比较了带 dropout 和确定性目标下的训练曲线，还在确定性设置中加入了拟牛顿方法 SFO。看图时要留意横轴，遍历数据集的次数相同，实际耗时可能相差很大。
- **CIFAR-10 卷积网络。** Adam 和 AdaGrad 起步都很快，后期 SGD 和 Adam 逐渐拉开了与 AdaGrad 的差距。作者观察到几轮之后二阶矩估计变得很小，分母受 $\epsilon$ 主导。他们据此推测，这次实验里，一阶矩平滑噪声的作用更突出。
- **偏差修正。** 作者在变分自编码器（VAE）上改变学习率和 $\beta_2$，考察去掉偏差修正会发生什么。这是我最想自己动手试的一组实验。

论文还给出了一个变体 **AdaMax**。如果把历史梯度的加权均方根推广到 $p$ 阶，再取 $p\to\infty$，就得到了一个带衰减的历史最大值。

$$
\begin{aligned}
u_t&=\max(\beta_2u_{t-1},|g_t|),\\
\theta_t&=\theta_{t-1}-\alpha\frac{\hat m_t}{u_t+\epsilon}.
\end{aligned}
$$

这里按实现习惯加了 $\epsilon$ 防止除零。$u_t$ 取的是逐坐标最大值，不涉及给历史观测分配平均权重，所以只对一阶矩做偏差修正。下面的全连接网络实验里，我也加入了 AdaMax。

## 我的复现实验

我手写了 Adam 和 AdaMax，先拿 Adam 与 `torch.optim.Adam` 做了逐步对照。在相同的初始参数和输入下跑 100 步，两个实现的最大参数差为 $5.77\times10^{-8}$。

下面三组 MNIST 实验都在 CPU 上运行，batch size 为 128，固定随机种子为 0。同一任务下各优化器从相同的模型参数出发。每个 epoch 结束后，切到评估模式，关闭 dropout，在该实验使用的全部训练样本上计算平均负对数似然（NLL）。**这里比较的是训练损失，不涉及测试集准确率。**

### 实验 A · 逻辑回归，谁起步最快？

![MNIST 逻辑回归的训练损失](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/mnist-logreg-2a144abe1cb9.png)

我把像素值缩放到 $[0,1]$，用一个从 784 维映射到 10 类的线性层做分类。训练目标额外加上 $10^{-4}\sum_i\theta_i^2$，表中汇报的 NLL 不含正则项。

| 优化器 | 固定学习率 | 第 1 轮 | 第 45 轮 |
|---|---:|---:|---:|
| SGD + Nesterov | 0.1 | 0.3045 | 0.2591 |
| AdaGrad | 0.05 | **0.3011** | 0.2541 |
| RMSProp | 0.001 | 0.3551 | 0.2547 |
| Adam | 0.001 | 0.3996 | **0.2529** |

如果只看最后一列，我会说 Adam 略占优势。可把图往左看，Adam 第一轮的损失反而最高。AdaGrad 的起步速度也比我读完论文后预想的快。

这里我给每种方法各选了一个固定学习率，没像原论文那样为每种方法搜索超参数。所以我更愿意把这张图理解成一次具体的训练记录。换一组学习率，曲线的先后顺序可能就变了。

### 实验 B · 两层各 1,000 个神经元的全连接网络

接下来把线性模型换成两个隐藏层，每层使用 ReLU 和 0.5 的 dropout，训练 100 个 epoch。图中纵轴采用对数刻度。

![MNIST 全连接网络的训练损失](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/mnist-mlp-41dcfa0acc71.png)

| 优化器 | 学习率 | 第 5 轮 | 第 10 轮 | 第 100 轮 |
|---|---:|---:|---:|---:|
| SGD + Nesterov | 0.01 | 0.0926 | 0.0467 | 0.000255 |
| AdaGrad | 0.01 | 0.0405 | 0.0178 | 0.000175 |
| RMSProp | 0.001 | 0.0435 | 0.0182 | 0.000727 |
| Adam | 0.001 | **0.0324** | 0.0161 | 0.000673 |
| AdaMax | 0.002 | 0.0365 | **0.0148** | **0.000021** |

第 5 轮，Adam 的训练损失只有 SGD + Nesterov 的约三分之一。第 10 轮，AdaMax 已经略微领先。到了第 100 轮，连 SGD + Nesterov 和 AdaGrad 的损失也都低于 Adam。

我最想补做的对照，是在训练后半段把 Adam 的全局学习率降下来，看看曲线还会不会在这个量级上来回波动。仅凭这一次运行，还分不清差距有多少来自优化器，有多少来自学习率设置。

### 实验 C · 关掉偏差修正，再把学习率调小呢？

这组实验沿用了论文第 6.4 节的思路。我把 VAE 换成上面的全连接网络，取 MNIST 训练集的前 20,000 个样本，固定 $\beta_1=0.9$，每组跑 10 个 epoch。

学习率取 $10^{-5},10^{-4},10^{-3},10^{-2},10^{-1}$，再组合三种 $\beta_2$ 和两种修正设置，共跑了 30 组。

![不同学习率与二阶矩衰减系数下的偏差修正实验](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/hparam-bias-correction-f5ea82313a85.png)

先固定学习率 $\alpha=0.001$，只看开关偏差修正的影响。

| $\beta_2$ | 有修正的 NLL | 无修正的 NLL |
|---:|---:|---:|
| 0.99 | 0.0168 | **0.0128** |
| 0.999 | 0.0177 | **0.0124** |
| 0.9999 | **0.0189** | 0.1782 |

前两行里，关掉修正的训练损失居然更低。到了第三行，情况一下子反了过来，无修正的损失约为有修正的 9.4 倍。

再允许两边分别从五个候选学习率里挑出训练损失最低的一个。

| $\beta_2$ | 有修正的最佳学习率 | 对应 NLL | 无修正的最佳学习率 | 对应 NLL |
|---:|---:|---:|---:|---:|
| 0.99 | 0.001 | 0.0168 | 0.001 | 0.0128 |
| 0.999 | 0.001 | 0.0177 | 0.001 | 0.0124 |
| 0.9999 | 0.001 | 0.0189 | **0.0001** | 0.0143 |

最后一行很有意思。关掉修正，把学习率从 0.001 降到 0.0001，损失就从 0.1782 降到了 0.0143。

回头看第一步的公式。取 $\beta_2=0.9999$ 时，无修正的第一步恰好放大约 $0.1/\sqrt{0.0001}=10$ 倍。把学习率缩小到十分之一，正好抵消第一步的放大。那后面呢？

对于同一段梯度历史，忽略 $\epsilon$，在更新非零的坐标上，两种步幅之比为

$$
\frac{|\Delta\theta_t^{\mathrm{uncorrected}}|}
{|\Delta\theta_t^{\mathrm{corrected}}|}
=\frac{1-\beta_1^t}{\sqrt{1-\beta_2^t}}.
$$

右边随 $t$ 变化，最终趋近于 1。况且两次训练一旦走到不同的位置，后续梯度也会不同。**调小一个固定学习率可以补偿部分影响，却无法在每一步都复现偏差修正。**

这组实验里，我最看重的结果是，打开修正后，三种 $\beta_2$ 在这张粗网格上都选中了 0.001。换句话说，同一个学习率更容易沿用。至于这种现象能否推广到更大的模型，还得再做实验。

### 实验 D · 把训练最初的几步放大看

为了单独观察零初始化的影响，我先把模型拿掉，直接从 $\mathcal N(1,0.5^2)$ 里采样梯度。这样就知道真实均值是 1，二阶原点矩是 $1^2+0.5^2=1.25$。

![一阶矩与二阶矩修正前后的轨迹](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/bias-correction-bff7625a5b17.png)

看右图。即使走了 50 步，未修正的二阶矩分给观测值的权重也只有 $1-0.999^{50}\approx4.88\%$。修正后的曲线很快回到了合理的量级，但头几步依然很抖。第一步只有一个样本，偏差修正也变不出更多数据。

再把模型换成一维函数 $f(x)=x^2/2$，从 $x=5$ 出发，给梯度加上标准差为 0.3 的高斯噪声，取 $\alpha=0.1$。

![带噪声二次函数上的两条优化轨迹](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/no-bias-trajectory-289342c0774c.png)

| 位移绝对值 | 第 1 步 | 第 2 步 | 第 3 步 | 第 4 步 | 第 5 步 |
|---|---:|---:|---:|---:|---:|
| 有修正 | 0.100 | 0.100 | 0.100 | 0.099 | 0.099 |
| 无修正 | 0.316 | 0.425 | 0.491 | 0.529 | 0.559 |

第一步的 0.316 正好对应前面算出的 3.16 倍。再看后四步，两条轨迹的步幅差距还在扩大。只看第一步，很容易低估这个效应。

## Adam 一定会收敛吗？

读原论文第 4 节时，有一篇后来的论文值得放在手边，即 Reddi 等人的 [On the Convergence of Adam and Beyond](https://arxiv.org/abs/1904.09237)（ICLR 2018）。

原论文在在线凸优化框架下讨论累积遗憾（regret）。设第 $t$ 轮选择 $x_t$，随后看到损失函数 $f_t$。等所有轮次结束，再回头挑出一个从头用到尾的最佳固定参数，两者累计损失的差就是

$$
R_T=\sum_{t=1}^T f_t(x_t)
-\min_{x\in\mathcal X}\sum_{t=1}^T f_t(x).
$$

原论文定理 4.1 在梯度和迭代点间距离有界、学习率按 $1/\sqrt t$ 衰减、一阶动量系数也随时间衰减等条件下，给出了 $O(\sqrt T)$ 的遗憾界。若该界成立，平均遗憾就会趋于零。Reddi 等人后来指出原证明存在问题，并给出了 Adam 在凸问题上也会失败的反例。

### 实验 E · 一个只有三个梯度的反例

我复现了其中一个周期性例子。设 $x\in[-1,1]$，每三步重复下面三个损失函数。

$$
f_{3k+1}(x)=101x,\qquad
f_{3k+2}(x)=-x,\qquad
f_{3k+3}(x)=-x.
$$

如果固定一个 $x$，每个周期的总损失就是 $99x$。显然应该选最左边的 $x=-1$。

现在让 Adam 自己走。设 $\beta_1=0$、$\beta_2=1/(1+101^2)$、$\alpha_t=0.1/\sqrt t$，从 0 出发，每次更新后把结果投影回 $[-1,1]$。

![周期性凸问题上 Adam 与 AMSGrad 的轨迹](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/adam-counterexample-9cea0cb89bd4.png)

跑完 20,000 步，最后 3,000 步的位置均值保留三位小数，Adam 是 **+1.000**，AMSGrad 是 **−1.000**。

为什么 Adam 会往右走？先忽略边界，观察训练后期的一个周期。这时相邻三步的学习率几乎相同。

1. 梯度为 101，分母也接近 101，向左走约一个学习率。
2. 梯度变成 −1，分母很快降到约 $\sqrt 2$，向右走约 0.71 个学习率。
3. 梯度仍是 −1，分母已经接近 1，再向右走约一个学习率。

三步加起来，向右的位移反而更大。原本决定最优解的那个大梯度，被它自己抬高的分母抵消了。

AMSGrad 额外保存二阶矩估计的历史最大值 $s_t=\max(s_{t-1},v_t)$，用它来构造分母。这样，后两步的分母就不会立刻缩小。在这个例子里，算法也就走向了正确的一端。

## 读完之后，还想做哪些实验？

**低精度下，两个滑动平均还能记住多小的变化？** 每个参数额外保存两个 FP32 状态需要 8 字节，是一个 BF16 权重所占空间的 4 倍。可如果直接把二阶矩写回 BF16，当 $\beta_2=0.999$ 时，增量 $0.001(g_t^2-v_{t-1})$ 可能小到被舍入掉。我想把状态存储精度和计算精度分开控制，统计多少次更新写回后数值没变。相关工作可以看 [8-bit Optimizers via Block-wise Quantization](https://arxiv.org/abs/2110.02861)。

**训练损失降得快，测试集表现也会更好吗？** [Wilson 等人](https://arxiv.org/abs/1705.08292)讨论了自适应优化方法与 SGD 的泛化差异。我的 MNIST 实验只记录了训练 NLL。下一步我想在 CIFAR-10 上用小型 ResNet，给各个优化器相同的调参预算，加入学习率衰减，换几个随机种子，同时记录训练损失和测试准确率。

**平均梯度之外，平均参数又会怎样？** 前面 GoogLeNet 提到的 Polyak 平均，以及 Adam 论文里讨论的参数指数移动平均，都是把训练过程中经过的多个位置综合起来。它们与动量平均的对象不同。最直接的对照，是在同一次训练中分别评估最后一步的参数和滑动平均后的参数。

如果只选一个问题继续追下去，我会选实验 C。重读 Adam 之前，我以为验证偏差修正很简单，关掉它，看损失会不会变高就行。真正把学习率也扫了一遍，才发现自己其实问了两个问题。

**沿用同一个学习率，换一组 $\beta_2$ 还能不能训好？如果允许重新调学习率，最后又能训到多好？**

在我这次实验里，偏差修正的好处更多地体现在第一个问题上。下次读到一个优化器「对超参数不敏感」，我会先去看它的学习率搜索范围，再看那条最漂亮的曲线。

---

延伸阅读 · 黄哲威（hzwer），[《大模型 60：SGD、Adam 到 Muon，优化器知识扫盲》](https://zhuanlan.zhihu.com/p/1951321670942986841)
