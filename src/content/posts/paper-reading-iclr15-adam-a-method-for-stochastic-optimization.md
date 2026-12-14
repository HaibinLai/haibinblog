---
title: 重读 Adam：从 SGD 到自适应矩估计与五组复现实验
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

[原论文](https://arxiv.org/pdf/1412.6980) · Diederik P. Kingma、Jimmy Lei Ba · ICLR 2015

[机器学习系列文章](https://www.haibinlaiblog.top/posts/large-scale-machine-learning-reading-list/) · [系列代码仓库](https://github.com/HaibinLai/large-scale-ml-reproduce)

假设一个参数的梯度是 1，另一个是 100。用最朴素的 SGD 更新，第二个参数会走出第一个参数 100 倍的距离。换成 Adam 呢？

有意思的是，**在第一步，两个参数几乎会走一样远。**

我们常用「Momentum 加 RMSProp，再做个偏差修正」来记 Adam 的公式。可要回答上面的问题，还得把这句话拆开来看。为什么要把梯度平方再开方？为什么两个滑动平均都从零开始，最后一除，偏差却没有抵消？如果去掉偏差修正，把学习率调小一点，效果又会怎样？

这篇博客里，我们从 SGD 一路推到 Adam，再回到我在 MNIST 上做的几组实验。最后一个问题的答案，多少有点出乎我的意料。

## 从 SGD 说起

想象一下走迷宫。要是能俯瞰整张地图，或许靠「瞪眼法」就能找到出口。训练神经网络时，我们通常只能在当前位置算一算损失和梯度，再决定下一步往哪儿走、走多远。

把这件事写成数学语言，迭代优化器就是一个映射。它接收当前参数、这一步获得的信息，以及此前保留下来的状态，给出下一步的参数和状态。

对于连续优化问题，随机搜索这类零阶方法只需要函数值，梯度下降这类一阶方法还会用到梯度，牛顿法则进一步利用二阶导数描述局部曲率。Adam 属于一阶方法。后面我们会反复见到「二阶矩」，这里的「二阶」指的是平方，和求两次导数是两回事。

### SGD 每次看多少数据？

设训练集有 $N$ 个样本，第 $i$ 个样本的损失是 $\ell_i(\theta)$。我们希望最小化平均损失

$$
L(\theta)=\frac{1}{N}\sum_{i=1}^N\ell_i(\theta).
$$

每走一步都把整个训练集算一遍，代价太高。于是我们随机抽取一小批样本 $B_t$，用这批样本的平均梯度估计全量梯度。这就是深度学习里常说的 mini-batch SGD。

$$
\begin{aligned}
g_t&=\frac{1}{|B_t|}\sum_{i\in B_t}\nabla\ell_i(\theta_{t-1}),\\
\theta_t&=\theta_{t-1}-\alpha g_t.
\end{aligned}
$$

下文统一用 $\alpha$ 表示学习率，用 $\epsilon$ 表示 Adam 分母里的小常数。涉及向量时，平方、开方和除法都按元素计算。

### 动量让优化器记住了什么？

换一批样本，梯度就可能换一个方向。如果连续几步都在同一个方向上前进，偶尔有一批样本让梯度反了过来，我们要不要立刻掉头？

Momentum 的做法是给过去的梯度保留一点发言权。为了方便和 Adam 对照，这里采用指数移动平均（EMA）的写法，令 $m_0=0$。

$$
\begin{aligned}
m_t&=\beta m_{t-1}+(1-\beta)g_t,\\
\theta_t&=\theta_{t-1}-\alpha m_t.
\end{aligned}
$$

把第一行展开，就能看到每一步梯度在当前更新中占多大分量。

$$
m_t=(1-\beta)\sum_{i=1}^{t}\beta^{t-i}g_i.
$$

当 $\beta=0.9$ 时，最近三次梯度的权重依次是 0.1、0.09 和 0.081。在狭长的山谷里，横跨谷底的梯度分量来回变号，平均后会相互抵消。沿着山谷向前的分量大多同号，就保留了下来。

![动量法的更新示意](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-223655-3c4da914c429.png)

有些教材把动量写成 $u_t=\beta u_{t-1}+g_t$。在零初始化、固定 $\beta$ 的条件下，两个写法相差一个常数因子 $m_t=(1-\beta)u_t$。对照论文里的学习率时，得先看看它用的是哪一种写法。

下面这张图还比较了普通动量和 Nesterov 动量，图示来自 Tian 的 Large Scale Machine Learning 课程讲义。

![普通动量与 Nesterov 动量](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-223854-b66f5d52bc75.png)

### 权重衰减和 L2 正则化

再来看另一个经常和 SGD 一起出现的操作。假设每次更新时，我们都把参数向零收缩一点。

$$
\theta_t=(1-\alpha\lambda)\theta_{t-1}-\alpha g_t.
$$

这就是权重衰减（Weight Decay）。只要 $0<\alpha\lambda<1$，即使这一步的数据梯度为零，非零权重的绝对值也会减小。

为什么偏好较小的权重？先看线性模型 $f(x)=w^\top x+b$。输入变化 $\Delta x$ 时，由柯西–施瓦茨不等式可得

$$
|\Delta f|=|w^\top\Delta x|\leq\|w\|_2\|\Delta x\|_2.
$$

在输入尺度固定的条件下，限制 $\|w\|_2$ 就能限制模型对微小扰动的敏感程度。类似地，对由线性层和 ReLU 组成的前馈网络，各层权重矩阵的谱范数之积给出了一个上界。

$$
\|f(x)-f(y)\|_2\leq
\left(\prod_{i=1}^n\|W_i\|_2\right)\|x-y\|_2.
$$

这个上界可能很松。尤其引入归一化层以后，单看权重大小，很难判断模型在测试集上表现如何。

另一种表达这种偏好的方式，是在损失中加入 L2 正则项。

$$
\tilde L(\theta)=L(\theta)+\frac{\lambda}{2}\|\theta\|_2^2.
$$

假设两个模型的训练损失都是 1，取 $\lambda=0.1$，看看这个额外的惩罚会怎样影响选择。

| 模型 | 权重 | 权重平方和 | 正则项 | 总损失 |
|---|---|---:|---:|---:|
| A | $[1,1,1]$ | 3 | 0.15 | 1.15 |
| B | $[3,0,0]$ | 9 | 0.45 | 1.45 |

这个目标函数更偏好 A。至于 A 的泛化能力是否更好，还得看未参与训练的数据。

将正则项的梯度代入朴素 SGD，有

$$
\begin{aligned}
\theta_t&=\theta_{t-1}-\alpha(g_t+\lambda\theta_{t-1})\\
&=(1-\alpha\lambda)\theta_{t-1}-\alpha g_t.
\end{aligned}
$$

两种写法恰好等价。换成 Adam，情况就不同了。把 $\lambda\theta$ 加进梯度，它也会参与两个滑动平均的计算。直接收缩参数则不会改变这一步的矩估计。这个区别，正是后来 [AdamW](https://arxiv.org/abs/1711.05101) 的出发点。

## 学习率该怎么调？

读早期的深度学习论文时，我很喜欢看作者是怎么调学习率的。

[AlexNet](https://papers.nips.cc/paper/4824-imagenet-classification-with-deep-convolutional-neural-networks) 用了大小为 128 的 mini-batch，动量系数为 0.9，权重衰减系数为 0.0005。把原文里的学习率记号换成 $\alpha$，更新过程可以写成

$$
\begin{aligned}
u_t&=0.9u_{t-1}-\alpha(g_t+0.0005\,\theta_{t-1}),\\
\theta_t&=\theta_{t-1}+u_t.
\end{aligned}
$$

注意，衰减项也进入了速度变量。作者从 0.01 开始训练，每当验证误差不再改善，就手动把学习率除以 10，整个训练过程一共调了三次。

![AlexNet 论文中的训练设置](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-214048-bfc9b64e79a9.png)

![学习率与训练过程](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-224038-84e759a33e64.png)

到了 [GoogLeNet](https://arxiv.org/abs/1409.4842)，作者使用异步 SGD，动量系数同样是 0.9，学习率则按预先设定的计划每 8 个 epoch 降低 4%。推理时使用经过 Polyak 平均的模型参数。

这两种做法都在回答**什么时候该把全局学习率调小**。但即使时间表选得很好，同一时刻，不同参数也可能需要完全不同的步幅。

想想一个词袋模型。「的」几乎每批都会出现，一个生僻词可能几千步才出现一次。等到这个生僻词第一次提供有用的梯度时，全局学习率或许已经降了好几轮。能不能让每个参数根据自己的更新历史来决定该走多远？

### AdaGrad 给每个参数记一笔账

[AdaGrad](https://jmlr.org/papers/v12/duchi11a.html) 为每个参数累加历史梯度的平方，再用累加值的平方根缩放当前梯度。

$$
\begin{aligned}
v_t&=v_{t-1}+g_t^2,\\
\theta_t&=\theta_{t-1}-\frac{\alpha}{\sqrt{v_t}+\epsilon}g_t.
\end{aligned}
$$

假设每次非零梯度的绝对值都是 1，忽略 $\epsilon$。一个参数第 100 次收到非零梯度，步幅是 $\alpha/10$。另一个参数第一次收到非零梯度，步幅仍是 $\alpha$。这就解释了 AdaGrad 为什么适合稀疏特征。

代价也很直观。过去的每一次更新都永久留在分母里。在全局学习率固定时，有效学习率只会减小或保持不变。

### RMSProp 让旧梯度逐渐退出

如果训练初期出现过一次特别大的梯度，几万步之后，它还应该对今天的更新有那么大的影响吗？

RMSProp 把累加换成了前面见过的指数移动平均。

$$
\begin{aligned}
v_t&=\beta_2v_{t-1}+(1-\beta_2)g_t^2,\\
\theta_t&=\theta_{t-1}-\frac{\alpha}{\sqrt{v_t}+\epsilon}g_t.
\end{aligned}
$$

旧梯度的影响逐渐减弱，分母就可以随近期的梯度尺度一起增减。对于数据分布随时间变化的在线学习任务，这一点尤其有用。

现在把几种算法排在一起，Adam 的轮廓已经很清楚了。

| 算法 | 保存了哪些历史信息 | 用来做什么 |
|---|---|---|
| 朴素 SGD | 无 | 直接跟随当前梯度 |
| Momentum | 梯度的指数移动平均 | 平滑更新方向 |
| AdaGrad | 梯度平方的累加和 | 根据全部历史调整步幅 |
| RMSProp | 梯度平方的指数移动平均 | 根据近期尺度调整步幅 |

Momentum 在平均 $g_t$，RMSProp 在平均 $g_t^2$。**如果把这两个平均值都留下来呢？**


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
