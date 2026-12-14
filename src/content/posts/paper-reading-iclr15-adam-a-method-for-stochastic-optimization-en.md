---
title: Revisiting Adam
description: "Why does Adam take nearly equal first steps when two gradients differ by a factor of 100? I work through the update, rerun the MNIST experiments, and test a convex counterexample."
publishedAt: 2026-12-14
updatedAt: 2026-12-14
category: Paper Reading
categories: []
tags:
  - AI
  - ML
language: en
translationKey: revisiting-adam
draft: false
showCitation: true
cardImage: https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/adam-figure-2a-63a9638efed2.png
cardImageFit: contain
---

[Adam: A Method for Stochastic Optimization](https://arxiv.org/pdf/1412.6980)

ICLR 2015 · Diederik P. Kingma and Jimmy Lei Ba

[Large-Scale Machine Learning reading list](https://www.haibinlaiblog.top/posts/large-scale-machine-learning-reading-list/) · [Code for the experiments](https://github.com/HaibinLai/large-scale-ml-reproduce)

Suppose two components of the gradient are 1 and 100. With plain SGD, the second parameter moves 100 times as far as the first. On Adam's first step, they move almost exactly the same distance. Why?

I want to go back to the Adam paper and work through how this familiar optimizer makes that decision.

First, what is an optimizer? Mathematically, an iterative optimizer is a map. Given the current parameters, its internal state, and the information it has about the objective, it returns the next parameters and state. Think of finding your way through a maze. If you can see the whole maze, you might spot the solution by inspection. Otherwise, you have to decide where to go one step at a time. That's where an iterative algorithm comes in.

The search space can be discrete or continuous. For continuous problems, one way to classify optimizers is by the highest order of derivative they use.

1. **Zeroth-order methods** use only values of the objective function. Random search and the Nelder–Mead algorithm are two examples.
2. **First-order methods** use the gradient to decide which way to move and how far. The classic example is gradient descent, which takes a step in the direction of the negative gradient to decrease the objective.
3. **Second-order and higher-order methods** also use information about how the gradient changes. Newton's method, for instance, uses the Hessian, the matrix of second partial derivatives, to account for local curvature when choosing a step. Computing, storing, and working with the full Hessian can be prohibitively expensive for a large neural network.

Adam is a first-order method. So what sets it apart from ordinary gradient descent? How much more can we get out of the same stream of gradients?

## Before Adam, there was SGD

When the Adam paper came out, a popular recipe for training deep networks was stochastic gradient descent (SGD) with momentum and weight decay. AlexNet, for example, used a batch size of 128 and a momentum coefficient of 0.9.

At each step, SGD samples a minibatch of training examples and uses it to estimate the gradient over the full training set. Before we get to Adam, let's look at what momentum and weight decay add to that basic update.

### Momentum

Plain SGD uses only the current gradient to update the parameters. But the gradients we've already computed also tell us something about the objective. Can we put them to use?

Picture a ball rolling down a hill. As it picks up speed, where it goes next depends on both the slope under it and the velocity it has built up. Momentum gives an optimizer a similar kind of memory. It carries a fraction of the previous update into the next one.

![How momentum carries a ball past a point where the gradient is zero](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-223655-3c4da914c429.png)

Along a coordinate where the gradient keeps pointing the same way, successive contributions add up. This can speed up progress even on a gentle slope. Along a coordinate where the sign keeps flipping, the contributions tend to cancel, damping the oscillations.

There are quite a few variations on this idea. Nesterov momentum, for instance, evaluates the gradient where momentum alone would take us. These illustrations come from Tian's *Large-Scale Machine Learning* lecture slides.

![Nesterov momentum evaluates the gradient at a lookahead point and corrects the proposed step](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-223854-b66f5d52bc75.png)

### Weight decay

We want a network that fits the training data and generalizes to new examples. One common way to encourage that is to keep the weights from growing too large. Weight decay shrinks each parameter toward zero by a small fraction at every step.

$$
\theta_{t+1}=\theta_t-\eta g_t-\eta\lambda\theta_t
$$

Collecting the terms in $\theta_t$ gives us

$$
\boxed{\theta_{t+1}=(1-\eta\lambda)\theta_t-\eta g_t}
$$

Here $\eta$ is the learning rate, $g_t$ is the current gradient estimate, and $\lambda$ controls the strength of weight decay. Even when the gradient is zero, the weights still shrink.

Why might that help with generalization? It depends on how the size of the weights relates to the complexity of the function the model learns.

#### 1. How sensitive is the output to the input?

Consider a linear model.

$$
f(x)=w^Tx+b
$$

If we perturb the input $x$ by a small amount $\Delta x$, the output changes by

$$
\begin{aligned}
\Delta f &=f(x+\Delta x)-f(x)\\
&=w^T\Delta x
\end{aligned}
$$

By the Cauchy–Schwarz inequality,

$$
\boxed{|\Delta f|\leq \|w\|_2\|\Delta x\|_2}
$$

For a perturbation of a given size, the larger the norm of the weights, the larger the maximum possible change in the output.

In other words, **the weight norm controls how sensitive this model can be to changes in its input.** Training data usually contain noise. A model that's highly sensitive to small changes can end up fitting that noise.

#### 2. Which of several good fits should we choose?

Suppose we're fitting a high-degree polynomial to some data.

$$
f(x)=w_0+w_1x+w_2x^2+\cdots+w_nx^n
$$

If the model is flexible enough, many different sets of coefficients may fit the training data well. Some give us a relatively smooth curve. Others produce sharp local oscillations as the curve follows the noise in the training examples.

Adding L2 regularization gives us the objective

$$
\min_\theta \underbrace{L(\theta)}_{\text{fit the data}} + \underbrace{\frac{\lambda}{2}\|\theta\|_2^2}_{\text{limit weight size}}
$$

When two solutions have similar training errors, this objective favors the one with the smaller parameter norm.

That's an **inductive bias**. We give the model a preference for a class of solutions that we think is more likely to capture the underlying pattern.

#### 3. What changes in a neural network?

Consider a feedforward network with several layers.

$$
f(x)=W_n\sigma(W_{n-1}\cdots\sigma(W_1x))
$$

If we use ReLU as the activation function, we have

$$
\|f(x_1)-f(x_2)\|_2 \leq \left(\prod_{i=1}^{n}\|W_i\|_2\right) \|x_1-x_2\|_2
$$

Here $\|W_i\|_2$ is the spectral norm of the weight matrix in layer $i$.

The product of these norms gives an upper bound on the network's **Lipschitz constant**. It tells us how much the network could amplify a change in the input. By keeping the weights small, weight decay can indirectly limit that amplification and make the network more stable.

#### 4. Do smaller weights always mean better generalization?

No. Shrink all the parameters toward zero and the model may lose the ability to fit the underlying pattern at all.

| Strength of weight decay | Possible outcome |
|---|---|
| Too low | Overfitting and high variance |
| Moderate | A balance between fitting the training data and generalizing to new examples |
| Too high | Underfitting and high bias |

In modern networks with layers such as batch normalization, the relationship between weight scale and function complexity is more subtle. Weight decay can also affect training by changing the effective learning rate.

**Weight decay gives the optimizer a preference among the many solutions that fit the data.** The training set alone rarely determines a unique model. When the preference for smaller parameter norms fits the problem at hand, it can help the model generalize.

### Weight decay and L2 regularization

If you've seen L2 regularization before, the weight decay update probably looks familiar. Let's add an L2 penalty to the original loss.

$$
\tilde L(\theta)=L(\theta)+\frac{\lambda}{2}\|\theta\|_2^2
$$

Differentiating gives us

$$
\nabla_\theta\tilde L(\theta) =\nabla_\theta L(\theta)+\lambda\theta
$$

Substitute this gradient into the plain SGD update and we get

$$
\begin{aligned}
\theta_{t+1} &=\theta_t-\eta(g_t+\lambda\theta_t)\\
&=(1-\eta\lambda)\theta_t-\eta g_t
\end{aligned}
$$

That's exactly the weight decay update we started with. **For plain SGD, L2 regularization and weight decay are mathematically equivalent.** Once we add momentum or adaptive learning rates, the two updates generally differ. This easy-to-miss detail was one of the motivations behind AdamW.

For a concrete example, suppose two models have the same training loss ($L=1.0$) and we set $\lambda=0.1$. Both sets of weights sum to 3, but Model A spreads the weight evenly across three coordinates. The L2 penalty favors Model A, which may be less prone to overfitting.

| Model | Weights | $\sum w^2$ | Penalty $\frac{\lambda}{2}\sum w^2$ | Total loss |
|---|---|---:|---:|---:|
| A | $[1,\,1,\,1]$ | 3 | 0.15 | 1.15 |
| B | $[3,\,0,\,0]$ | 9 | 0.45 | 1.45 |

Now let's look at AlexNet. The paper uses $\epsilon$ for the learning rate shared by all parameters, the quantity I've been calling $\eta$. With a weight decay coefficient of 0.0005, the term $-0.0005\cdot\epsilon\cdot w_i$ enters the velocity update. Expanding that update gives us

$$
w_{i+1} = w_i + \underbrace{0.9\,v_i}_{\text{momentum}} - \underbrace{0.0005\,\epsilon\,w_i}_{\text{decay}} - \underbrace{\epsilon\,\text{gradient}}_{\text{learning}}
$$

![Section 5 of the AlexNet paper shows how momentum, weight decay, and the minibatch gradient enter the update](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-214048-bfc9b64e79a9.png)

The AlexNet authors started with a learning rate of 0.01. Whenever the validation error stopped improving, they divided the learning rate by 10. They did this three times over the course of training, each time by watching the validation curve and making the call themselves.

![SGD loss curves showing how the learning rate affects the initial speed of training and the final loss](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/paste-20261206-224038-84e759a33e64.png)

## From SGD to adaptive learning rates

By the time Adam appeared, training deep networks with SGD, momentum, and weight decay was already common practice. Here's how the authors of GoogLeNet described their training procedure in 2014.

> Our training used asynchronous stochastic gradient descent with 0.9 momentum, fixed learning rate schedule (decreasing the learning rate by 4% every 8 epochs). Polyak averaging was used to create the final model used at inference time.

GoogLeNet also used a momentum coefficient of 0.9. This time the authors decided in advance when to turn down the learning rate and by how much. Every eight epochs, they cut it by 4%.

Think back to the maze. At every step, an optimizer has to answer two questions.

1. Which way should I go?
2. How far should I move?

Momentum uses past gradients to help with the first question. The second still takes a fair amount of judgment. A learning rate that's too high can make the loss oscillate wildly or even diverge. Set it too low and we may run out of compute before the model has learned much.

What makes tuning especially tricky is that a good learning rate depends on several things at once.

- The batch size
- How far along we are in training
- The local geometry of the loss surface, including its slope and curvature
- The amount of noise in the gradient estimates

Change even one of these and a learning rate that worked well before may stop working. Finding a new one can take several training runs, sometimes a full grid search. That gets expensive.

For a closer look at these interactions, I recommend two posts by Jianlin Su, both in Chinese.

- [How should the learning rate change as batch size increases?](https://kexue.fm/archives/10542)
- [How does Adam's epsilon affect the learning rate scaling law?](https://kexue.fm/archives/10563)

Even if we find a good global learning rate, why should every parameter use the same one? In a high-dimensional space, gradient magnitudes, the frequency with which gradients change, and local curvature can all vary widely from one coordinate to the next. A step that's already too large in one direction can still be too small in another.

Could we use what we observe during training to adjust the learning rate for each parameter individually? That's the idea behind **adaptive learning rates**.

### AdaGrad

AdaGrad sets the effective learning rate for each parameter using the running sum of its squared gradients.

$$
v_t=v_{t-1}+g_t^2
$$

$$
\theta_{t+1}=\theta_t- \frac{\eta}{\sqrt{v_t}+\epsilon}g_t
$$

Squaring, taking the square root, and dividing all happen element by element. From here on, $\epsilon$ denotes a small constant in the denominator. We'll come back to what it does in Adam.

As a parameter accumulates a large sum of squared gradients, its effective learning rate falls. A parameter that rarely sees a nonzero gradient can retain a relatively high learning rate. That's why AdaGrad works particularly well with sparse gradients.

The drawback is that every squared gradient is nonnegative. The sum $v_t$ can only grow or stay the same, so the effective learning rate can never increase. Eventually it may get so small that learning all but stops.

### RMSProp

If the problem with AdaGrad is that it keeps accumulating squared gradients forever, what if we let it forget some of the past?

RMSProp uses the same idea we saw in momentum, an **exponential moving average (EMA)**, to keep track of the squared gradients.

$$
v_t=\beta v_{t-1}+(1-\beta)g_t^2
$$

$$
\theta_{t+1}=\theta_t- \frac{\eta}{\sqrt{v_t}+\epsilon}g_t
$$

The older a gradient is, the less it contributes. As the scale of recent gradients changes, the effective learning rate can rise or fall.

This ability to forget makes RMSProp a good fit for online learning and nonstationary objectives. Basic RMSProp tracks only the squared gradients. It also leaves the bias from initializing the moving average at zero uncorrected.

## Adam

Let's put the optimizers we've seen so far side by side.

| Optimizer | What it remembers | How it uses that information |
| -------- | ----------- | ------------- |
| SGD | Nothing from previous steps | Updates the parameters using the current gradient |
| Momentum | Exponential moving average of gradients | Smooths out changes in the update direction |
| AdaGrad | Running sum of squared gradients | Adapts the learning rate for each parameter |
| RMSProp | Exponential moving average of squared gradients | Adjusts the learning rate to the recent scale of the gradients |

Did you notice how similar the equations for Momentum and RMSProp look?

Momentum keeps an exponential moving average of the gradients.

$$
 m_t=\beta_1m_{t-1}+(1-\beta_1)g_t
$$

RMSProp keeps an exponential moving average of the squared gradients.

$$
 v_t=\beta_2v_{t-1}+(1-\beta_2)g_t^2
$$

The first average captures the direction and magnitude of past gradients. The second tells us how large those gradients tend to be. What if we kept both, using the first to decide which way to go and the second to adjust how far we move?

That brings us back to Adam. In the introduction to their paper, Kingma and Ba explain what they had in mind.

> Our method is designed to combine the advantages of two recently popular methods: AdaGrad (Duchi et al., 2011), which works well with sparse gradients, and RMSProp (Tieleman & Hinton, 2012), which works well in on-line and non-stationary settings.

They wanted Adam to handle sparse gradients as well as AdaGrad while retaining RMSProp's ability to adapt to online learning and changing objectives. The opening sentence of the abstract tells us how they went about it.

> We introduce Adam, an algorithm for first-order gradient-based optimization of stochastic objective functions, based on adaptive estimates of lower-order moments.

The statistical term that caught my eye here was **moments**. In fact, Adam takes its name from **Adaptive Moment Estimation**. What exactly is a moment? How can estimating the moments of a gradient help us train a neural network? And what do moments have to do with Momentum and RMSProp?

## The two moments Adam estimates

To see what the [original paper](https://arxiv.org/pdf/1412.6980) means by a moment, let's start with a single random variable.

### What is a moment?

The $k$th raw moment of a random variable $X$ is $\mathbb E[X^k]$. If we subtract the mean before taking the moment, we get a central moment. A few of these will already be familiar.

| Statistic | Definition | Common name |
|---|---|---|
| First raw moment | $\mathbb E[X]$ | Mean |
| Second raw moment | $\mathbb E[X^2]$ | Mean square |
| Second central moment | $\mathbb E[(X-\mathbb E[X])^2]$ | Variance |

Even if we hold the model parameters fixed, a different batch of training examples can give us a different gradient. We can therefore treat each component of the gradient as a random variable. Adam tracks its first and second raw moments with two moving averages.

$$
\begin{aligned}
m_t&=\beta_1m_{t-1}+(1-\beta_1)g_t,\\
v_t&=\beta_2v_{t-1}+(1-\beta_2)g_t^2.
\end{aligned}
$$

Take a closer look at the second line. It estimates the mean of the squared gradients. To get the variance, we'd still need to subtract the square of the mean.

$$
\operatorname{Var}(g)=\mathbb E[g^2]-(\mathbb E[g])^2.
$$

### Why divide by the square root of the second moment?

Let's set moving averages aside for a minute and take ordinary arithmetic averages of three sequences. I'll write $\overline{g}$ for the mean and $\sqrt{\overline{g^2}}$ for the root mean square (RMS).

| Gradient sequence | Mean | RMS | Mean / RMS |
|---|---:|---:|---:|
| $[1,1,1,1]$ | 1 | 1 | 1 |
| $[100,100,100,100]$ | 100 | 100 | 1 |
| $[1,-1,1,-1]$ | 0 | 1 | 0 |

Compare the first two rows. Multiplying every gradient by 100 multiplies both the mean and the RMS by 100, leaving their ratio unchanged. Now compare the first and third rows. The gradients have the same magnitude at every step, but when their signs alternate, they cancel out in the numerator.

That's how I think about the Adam update. The numerator carries the direction, and the denominator gives us a scale to measure it against. Taking the square root gives the denominator the same units as the numerator.

In the table, both averages give each observation the same weight. Adam typically uses two different decay rates. That detail matters. As we'll see, the size of an update can sometimes exceed the learning rate $\alpha$.

## What exactly does bias correction fix?

Adam initializes both $m_0$ and $v_0$ to zero. Suppose the gradient in one coordinate is 1 at the first step. With the paper's recommended values of $\beta_1=0.9$ and $\beta_2=0.999$, we get

$$
m_1=0.1,\qquad v_1=0.001.
$$

Both estimates are too small. Could the two errors cancel out when we divide? Ignoring $\epsilon$ for a moment, we get

$$
\frac{m_1}{\sqrt{v_1}}=\frac{0.1}{\sqrt{0.001}}\approx3.162.
$$

**The numerator has shrunk to 10% of its original value, but the denominator is down to about 3.16%.** So we end up taking a much larger first step.

### Where does the missing weight go?

Let's expand $m_t$ and add up the weights assigned to the gradients we've actually observed.

$$
\begin{aligned}
m_t&=(1-\beta_1)\sum_{i=1}^{t}\beta_1^{t-i}g_i,\\
(1-\beta_1)\sum_{i=1}^{t}\beta_1^{t-i}&=1-\beta_1^t.
\end{aligned}
$$

The remaining weight, $\beta_1^t$, goes to the initial value of zero. The same reasoning applies to the second moment. The table shows how much weight each estimate gives to the observed gradients under the default settings.

| Step $t$ | First moment · $1-\beta_1^t$ | Second moment · $1-\beta_2^t$ |
|---:|---:|---:|
| 1 | 10.00% | 0.10% |
| 10 | 65.13% | 1.00% |
| 100 | 99.997% | 9.52% |
| 1,000 | ≈100% | 63.23% |
| 5,000 | ≈100% | 99.33% |

By step 100, the zero initialization barely affects the first moment. For the second moment, the observations still account for less than 10% of the weight. With sparse gradients, we often want a large $\beta_2$ to keep a longer history. That also makes the effect of initialization last longer.

The fix is to rescale the weights on the observations so they sum to one.

$$
\boxed{
\hat m_t=\frac{m_t}{1-\beta_1^t},\qquad
\hat v_t=\frac{v_t}{1-\beta_2^t}
}
$$

Why call this bias correction? Suppose $\mathbb E[g_i]=\mu$ and $\mathbb E[g_i^2]=\nu$ at every step over this period. Then

$$
\mathbb E[m_t]=(1-\beta_1^t)\mu,\qquad
\mathbb E[v_t]=(1-\beta_2^t)\nu.
$$

After correction, the two estimates have expectations $\mu$ and $\nu$, respectively. During training, the gradient distribution keeps changing. The correction removes the effect of starting at zero, but the moving averages can still lag behind the current distribution.

## Implementing Adam

We can now write down the final step of Algorithm 1 in the paper.

$$
\boxed{\theta_t=\theta_{t-1}-\alpha
\frac{\hat m_t}{\sqrt{\hat v_t}+\epsilon}}
$$

Back to our opening question. How far does Adam move a parameter on the very first step? After bias correction, $\hat m_1=g_1$ and $\hat v_1=g_1^2$. The change in each coordinate is therefore

$$
\Delta\theta_1=-\alpha\frac{g_1}{|g_1|+\epsilon}.
$$

As long as $|g_1|$ is much larger than $\epsilon$, this is approximately $-\alpha\,\operatorname{sign}(g_1)$. So if one parameter has a gradient of 1 and another has a gradient of 100, Adam subtracts about $\alpha$ from each on the first step.

Here's the full update for a single parameter tensor. We'll assume backpropagation gives us the current gradient at each step. We initialize the two state tensors just once, at the start of training.

```python
# Adam from scratch for a single parameter tensor
m = torch.zeros_like(p)
v = torch.zeros_like(p)
t = 0

for step in range(num_steps):
    t += 1
    g = grad(p)                              # Gradient for the current minibatch

    m = beta1 * m + (1 - beta1) * g          # First moment
    v = beta2 * v + (1 - beta2) * g * g      # Second moment (elementwise square)

    m_hat = m / (1 - beta1 ** t)             # Bias correction
    v_hat = v / (1 - beta2 ** t)

    p = p - lr * m_hat / (v_hat.sqrt() + eps)
```

One detail is easy to get wrong here. The next step needs $m_t$ and $v_t$. If we write the corrected estimates back into the state, we'll end up correcting the same history twice.

### Is ε just there to prevent division by zero?

We can learn more by comparing $\epsilon$ with $\sqrt{\hat v_t}$ than by looking at the default value of $10^{-8}$ in isolation.

- When $\sqrt{\hat v_t}\gg\epsilon$, the update is approximately $-\alpha\hat m_t/\sqrt{\hat v_t}$. If we multiply the entire gradient history for this coordinate by the same positive constant, the numerator and denominator scale by almost the same factor, so the update barely changes.
- When $\sqrt{\hat v_t}\ll\epsilon$, the update is approximately $-(\alpha/\epsilon)\hat m_t$. In this coordinate, Adam now behaves much like momentum with bias correction.

Try a first gradient of $10^{-10}$. With $\epsilon=10^{-8}$, the first step has a magnitude of just $\alpha/101$. At this scale, $\epsilon$ has a direct effect on how far we move.

It also puts an upper bound on the coefficient multiplying $\hat m_t$.

$$
\alpha_t^{\mathrm{eff}}=\frac{\alpha}{\sqrt{\hat v_t}+\epsilon}
\leq\frac{\alpha}{\epsilon}.
$$

That bound applies to the coefficient. **Can the actual step exceed $\alpha$?** Yes. Suppose the gradient in one coordinate stays at zero for a long time and takes its first nonzero value at step $t$. By then, both bias correction factors are close to 1. Ignoring $\epsilon$, we get

$$
|\Delta\theta_t|\approx
\alpha\frac{1-\beta_1}{\sqrt{1-\beta_2}}
\approx3.16\alpha.
$$

In both examples, the coordinate has just received its first nonzero gradient. Why does it matter whether that happens at the start of training or much later? The correction factors count how many steps have elapsed, and all those earlier zeros count as observations.

Near an optimum, frequent changes in direction can shrink the numerator. Even so, with a fixed learning rate, Adam offers no guarantee that the step size will go to zero. It's still worth thinking about how to schedule the global learning rate. For more on how batch size and $\epsilon$ interact, I recommend two posts by Jianlin Su, [How should the learning rate change as batch size increases?](https://kexue.fm/archives/10542) and [How does Adam's epsilon affect the learning rate scaling law?](https://kexue.fm/archives/10563).

## Experiments in the original paper

In Section 6, the authors compare these algorithms on several datasets.

- **Logistic regression.** On MNIST, Adam and SGD with Nesterov momentum performed similarly, and both were faster than AdaGrad. On IMDB, where the inputs were sparse, 10,000-dimensional bag-of-words vectors, Adam tracked AdaGrad more closely. Both were faster than SGD.
- **Fully connected networks on MNIST.** The authors compared training curves with dropout and with a deterministic objective. In the deterministic setting, they also included SFO, a quasi-Newton method. Keep an eye on the horizontal axis. The same number of passes through the data can take very different amounts of time.
- **Convolutional networks on CIFAR-10.** Adam and AdaGrad both made rapid progress at first. Later, SGD and Adam gradually pulled ahead of AdaGrad. The authors noticed that after a few epochs, the second moment estimates had become so small that $\epsilon$ dominated the denominator. They suggested that in this experiment, the first moment may have played a larger role by smoothing out noise.
- **Bias correction.** The authors varied the learning rate and $\beta_2$ while training a variational autoencoder (VAE) to see what happened when they turned off bias correction. This was the experiment I most wanted to try myself.

The paper also introduces a variant called **AdaMax**. If we generalize the weighted root mean square of past gradients to order $p$ and take the limit as $p\to\infty$, we get a running maximum that decays over time.

$$
\begin{aligned}
u_t&=\max(\beta_2u_{t-1},|g_t|),\\
\theta_t&=\theta_{t-1}-\alpha\frac{\hat m_t}{u_t+\epsilon}.
\end{aligned}
$$

I've added $\epsilon$ here to guard against division by zero, as is common in implementations. Since $u_t$ takes a maximum in each coordinate, there are no averaging weights to assign to past observations. Only the first moment needs bias correction.

## Reproducing the experiments

One thing puzzled me after my first run on MNIST. If Adam brought the loss down so quickly in the first few epochs, how did SGD catch up by the end? Looking back at my code, I realized I'd set Adam's learning rate to $0.001$ and left it there all the way through epoch 100.

So I ran the experiments again. This time I wanted to answer two questions. How close had Adam actually come to the minimum? What would happen if I lowered the learning rate only in the second half of training?

I ran the next three experiments on an RTX 5070 Ti with a batch size of 128. In Experiments A and B, I split the 60,000 MNIST training images into training and validation sets, reserving 5,000 for validation. I chose learning rates based on validation negative log-likelihood (NLL). Once I'd chosen the rates, I trained each model from scratch on the full training set with three different random seeds. Runs with the same seed shared the same initialization and sample order. I kept the test set out of the tuning process.

### Experiment A · How close does logistic regression get to the minimum?

Let's start with a problem whose minimum we can compute quite accurately. I scaled the pixel values to $[0,1]$ and used a single linear layer to map 784 inputs to 10 classes. I kept the L2 penalty from the previous run, giving the training objective

$$
F(\theta)=\mathrm{NLL}_{\mathrm{train}}(\theta)+10^{-4}\|\theta\|_2^2.
$$

Here $\theta$ includes both weights and biases. The objective is strongly convex. I solved it separately using full-batch L-BFGS-B in double precision and obtained a reference minimum of approximately **0.276297**.

When I went back to [Section 6.1 of the Adam paper](https://arxiv.org/pdf/1412.6980#page=5), I noticed that the authors used $\alpha_t=\alpha/\sqrt t$ for logistic regression, where $t$ counts parameter updates. I'd missed that detail in my first attempt. This time I tried two schedules, a fixed learning rate and inverse square root decay. For each optimizer and schedule, I tried 9 initial learning rates and chose one based on validation NLL at epoch 45.

![Gap between the regularized training objective and the reference minimum for logistic regression on MNIST](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/rerun/en/mnist_logreg.png)

The table reports averages over the three retraining runs at epoch 45. The last column gives the regularized training objective minus the reference minimum.

| Optimizer | Schedule | Initial rate | Training NLL | Objective with L2 | Gap to minimum |
|---|---|---:|---:|---:|---:|
| SGD + Nesterov | Fixed | 0.02 | 0.255523 | 0.279045 | 0.002748 |
| SGD + Nesterov | Inverse square root | 2 | 0.252872 | 0.277862 | 0.001565 |
| AdaGrad | Fixed | 0.05 | 0.253619 | 0.277956 | 0.001659 |
| AdaGrad | Inverse square root | 0.2 | 0.297947 | 0.317282 | 0.040984 |
| RMSProp | Fixed | 0.0005 | 0.255939 | 0.279354 | 0.003056 |
| RMSProp | Inverse square root | 0.05 | 0.254354 | 0.282192 | 0.005895 |
| Adam | Fixed | 0.0005 | 0.255400 | 0.278880 | 0.002583 |
| Adam | Inverse square root | 0.05 | 0.253268 | 0.277781 | 0.001484 |

Here's an interesting detail. SGD + Nesterov had the lowest training NLL. Once I added the penalty back in, Adam had a slight edge. Their objective values differed by only about 0.000082, less than the variation across the three runs.

For Adam, retuning the initial learning rate and adding decay narrowed the gap to the reference minimum by about 43%. But I changed two things at once. To isolate the effect of learning rate decay, we can hold the entire first half of training fixed.

### Experiment B · Lowering the learning rate halfway through training

I went back to the same fully connected network as before. It had two hidden layers with 1,000 ReLU units each and a dropout probability of 0.5 in each layer. At the end of every epoch, I turned off dropout and computed NLL on the full training set.

I started both Adam runs at a learning rate of 0.001 and kept it there for 50 epochs. I matched the initialization, sample order, and even the sequence of dropout masks. I checked the logs epoch by epoch. For all three seeds, the two runs had identical records for the first 50 epochs.

At epoch 51, I left one run unchanged and lowered the learning rate in the other to 0.0001. At epoch 81, I lowered it again to 0.00001. I also tried a smaller learning rate from the start and experimented with cosine decay.

![Training NLL and the norm of Adam's actual parameter updates under different learning rate schedules](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/rerun/en/adam_schedule.png)

| Initial rate | Schedule | Training NLL at epoch 10 | Training NLL at epoch 100 | Test NLL | Test accuracy |
|---:|---|---:|---:|---:|---:|
| 0.001 | Fixed | 0.01753 | 0.0009405 | 0.11034 | 98.57% |
| 0.001 | Step decay | 0.01753 | 0.0001317 | 0.07880 | 98.74% |
| 0.001 | Cosine decay | 0.01779 | 0.0000295 | 0.09019 | 98.75% |
| 0.0001 | Fixed | 0.05092 | 0.0001157 | 0.07494 | 98.52% |
| 0.0001 | Cosine decay | 0.05130 | 0.0001632 | 0.06271 | 98.50% |

Look at the left panel around epoch 50. The two curves had overlapped until then, but they separated almost immediately after I lowered the learning rate. I saw the same pattern for all three seeds. At epoch 100, switching from a fixed learning rate of 0.001 to step decay reduced mean training NLL by **86%**.

The right panel shows how far the parameters actually moved. On the last minibatch of each sampled epoch, I measured the Euclidean distance $\|\theta_t-\theta_{t-1}\|_2$ between the full parameter vectors before and after the update. With a fixed rate of 0.001, individual steps late in training were still on the same order of magnitude as the early ones.

That helps explain why SGD caught up in my first MNIST run. **Adam adjusts the step size for each parameter based on past gradients, but we still need to decide when to lower the global learning rate.**

Of course, decay doesn't always reduce training loss. When I started at 0.0001, adding cosine decay actually raised the final training NLL by about 41%, even as it lowered test NLL by about 16%.

#### What if every optimizer gets the same tuning budget?

I tried 4 fixed learning rates for each of six optimizers and selected the initial rate using validation NLL at epoch 30. Then I trained for 100 epochs under each of two schedules, one fixed and one with cosine decay. The cosine runs started at the rate selected for the fixed schedule, with no extra tuning.

![Training loss and test accuracy for six optimizers with fixed learning rates and cosine decay](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/rerun/en/all_optimizers.png)

Here are the fixed-rate runs on their own for comparison with my earlier experiment.

| Optimizer | Selected learning rate | Training NLL | Test NLL | Test accuracy |
|---|---:|---:|---:|---:|
| SGD + Nesterov | 0.01 | 0.0002715 | 0.05814 | 98.60% |
| AdaGrad | 0.01 | 0.0002006 | 0.06298 | 98.66% |
| RMSProp | 0.0001 | 0.0000677 | 0.08699 | 98.59% |
| Adam | 0.0001 | 0.0001157 | 0.07494 | 98.52% |
| AdaMax | 0.0006 | 0.0000875 | 0.06833 | 98.57% |
| AdaDelta | 0.1 | 0.0005961 | 0.05551 | 98.57% |

In my previous experiment, Adam finished with a higher training loss than SGD + Nesterov. This time, the chosen learning rate for Adam was an order of magnitude smaller, and the two switched places.

Look again at the table. RMSProp had the lowest training NLL, AdaDelta had the lowest test NLL, and AdaGrad had the highest test accuracy. With only three seeds, a few hundredths of a percentage point could change the ranking. The more interesting question is what we really want to compare. Do we care most about training speed, the final fit to the training data, or performance on new examples?

### Experiment C · Turning off bias correction and lowering the learning rate

I originally ran this experiment with an MNIST classifier. This time I went back to [Section 6.4 of the paper](https://arxiv.org/pdf/1412.6980#page=8) and switched to a variational autoencoder (VAE). The encoder and decoder each had one hidden layer with 500 Softplus units. The latent variable was a 50-dimensional Gaussian vector. I used the negative of the evidence lower bound (ELBO) as the loss and averaged it over images. Lower is better, and the scale differs from that of the classification NLL above.

I first fixed $\beta_1=0.9$ and the learning rate $\alpha=0.001$, varying only $\beta_2$ and whether bias correction was on. The table shows mean training loss over three seeds.

![VAE training curves with and without bias correction for two values of the second moment decay rate](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/rerun/en/vae_paired.png)

| $\beta_2$ | Epoch 10 · On | Epoch 10 · Off | Epoch 100 · On | Epoch 100 · Off |
|---:|---:|---:|---:|---:|
| 0.999 | 106.41 | 105.46 | 99.62 | 99.05 |
| 0.9999 | 106.51 | 135.64 | 99.74 | 103.64 |

One extra 9 changed the conclusion. At $\beta_2=0.999$, turning correction off gave a slightly lower loss. At 0.9999, the loss without correction was higher at epoch 10 by about 29. Even at epoch 100, the gap was still about 3.9. For each setting, all three seeds agreed on the direction of the effect.

Could I make up the difference by retuning the learning rate after turning off correction?

With the seed fixed, I varied $\beta_1$ over 0 and 0.9, and $\beta_2$ over 0.99, 0.999, and 0.9999. I varied the learning rate by factors of ten from $10^{-5}$ to $10^{-1}$. Running each configuration with and without bias correction gave me 60 runs in all.

![Full hyperparameter grid for VAE bias correction at epochs 10 and 100](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/rerun/en/vae_grid.png)

Two of the runs with $\beta_1=0.9$, $\beta_2=0.9999$, and correction turned off caught my eye.

| Learning rate | Training loss at epoch 10 | Training loss at epoch 100 |
|---:|---:|---:|
| 0.0001 | 114.00 | 103.32 |
| 0.001 | 135.81 | 102.58 |

If I'd stopped at 10 epochs, I would have chosen 0.0001. By epoch 100, 0.001 had a slight edge. For comparison, with the same seed, correction on, and a learning rate of 0.001, the loss at epoch 100 was 99.52.

Let's revisit the formula for the first step. If we ignore $\epsilon$ and assume the same gradient history, the ratio of the two step sizes in any coordinate with a nonzero update is

$$
\frac{|\Delta\theta_t^{\mathrm{uncorrected}}|}
{|\Delta\theta_t^{\mathrm{corrected}}|}
=\frac{1-\beta_1^t}{\sqrt{1-\beta_2^t}}.
$$

With the settings above, turning off correction makes the first step exactly 10 times as large. Cutting the learning rate to a tenth of its original value cancels that increase exactly on the first step. But as $t$ grows, the ratio approaches 1. And once the two runs reach different points, their subsequent gradients will differ too. A smaller fixed learning rate can offset some of the effect, but it can't reproduce bias correction at every step.

For some configurations, the first 10 epochs gave no hint of trouble. With $\beta_1=0.9$, $\beta_2=0.999$, and a learning rate of 0.01, the run with correction reached epoch 10 with a loss of 113.75. The first nonfinite value appeared at epoch 49. Across the 30 pairs in the full grid, 17 saw both runs complete all 100 epochs. In 2 pairs, only the run with correction finished. In the other 11, numerical problems cut both runs short.

The clearest benefit of bias correction in this experiment was that I could keep using the same learning rate when $\beta_2$ got very close to 1. Which run finished with the lowest loss still depended on the learning rate and the training budget.

### Experiment D · A closer look at the first few steps

To isolate the effect of zero initialization, I first took the model out of the picture and sampled gradients directly from $\mathcal N(1,0.5^2)$. That way I knew the true mean was 1 and the second raw moment was $1^2+0.5^2=1.25$.

![First and second moment estimates before and after bias correction](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/bias-correction-bff7625a5b17.png)

Look at the right panel. Even after 50 steps, the uncorrected second moment estimate assigns a total weight of just $1-0.999^{50}\approx4.88\%$ to the observations. The corrected curve quickly reaches the right order of magnitude, though it's still quite noisy in the first few steps. At the first step there's only one sample. Bias correction can't give us more data.

Next, I tried the one-dimensional function $f(x)=x^2/2$. I started at $x=5$, added Gaussian noise with a standard deviation of 0.3 to the gradient, and set $\alpha=0.1$.

![Two optimization paths on a quadratic with noisy gradients](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/no-bias-trajectory-289342c0774c.png)

| Absolute displacement | Step 1 | Step 2 | Step 3 | Step 4 | Step 5 |
|---|---:|---:|---:|---:|---:|
| With correction | 0.100 | 0.100 | 0.100 | 0.099 | 0.099 |
| Without correction | 0.316 | 0.425 | 0.491 | 0.529 | 0.559 |

The first uncorrected step of 0.316 is about 3.16 times the corrected step, just as we calculated earlier. Over the next four steps, the gap between the two step sizes keeps widening. Looking only at the first step makes it easy to underestimate the effect.

## Does Adam always converge?

When reading Section 4 of the original paper, it's worth keeping a later paper handy, [On the Convergence of Adam and Beyond](https://arxiv.org/abs/1904.09237) by Reddi et al. (ICLR 2018).

The original paper studies cumulative regret in online convex optimization. On round $t$, we choose $x_t$ and then see the loss function $f_t$. Once all the rounds are over, we can look back and choose the best fixed parameter we could have used throughout. The difference between our cumulative loss and that of this fixed choice is

$$
R_T=\sum_{t=1}^T f_t(x_t)
-\min_{x\in\mathcal X}\sum_{t=1}^T f_t(x).
$$

Theorem 4.1 of the original paper claims a regret bound of $O(\sqrt T)$. Its assumptions include bounded gradients, bounded distances between iterates, a learning rate that decays as $1/\sqrt t$, and a decay coefficient for the first moment that also decreases over time. If the bound held, average regret would tend to zero. Reddi et al. later identified a flaw in the proof and gave counterexamples in which Adam fails even on convex problems.

### Experiment E · A counterexample with just three gradients

I reproduced one of their periodic examples. Let $x\in[-1,1]$ and repeat the following three loss functions every three steps.

$$
f_{3k+1}(x)=101x,\qquad
f_{3k+2}(x)=-x,\qquad
f_{3k+3}(x)=-x.
$$

For a fixed $x$, the total loss in each cycle is $99x$. The obvious choice is the left endpoint, $x=-1$.

Now let's see where Adam goes. I set $\beta_1=0$, $\beta_2=1/(1+101^2)$, and $\alpha_t=0.1/\sqrt t$. I started at 0 and projected the result back onto $[-1,1]$ after every update.

![Adam and AMSGrad trajectories on a periodic convex problem](https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/paper-reading-iclr15-adam-a-method-for-stochastic-optimization/adam-counterexample-9cea0cb89bd4.png)

After 20,000 steps, I averaged the positions over the last 3,000 steps. Rounded to three decimal places, the means were **+1.000** for Adam and **−1.000** for AMSGrad.

Why does Adam move to the right? Let's ignore the boundaries for a moment and look at a single cycle late in training, when the learning rate is nearly constant over three consecutive steps.

1. The gradient is 101 and the denominator is close to 101, so Adam moves left by about one learning rate.
2. The gradient changes to −1 and the denominator quickly falls to about $\sqrt 2$, so Adam moves right by about 0.71 times the learning rate.
3. The gradient is still −1 and the denominator is now close to 1, so Adam moves right again by about one learning rate.

Add up the three steps and the net movement is to the right. The large gradient that determines the optimum also drives up its own denominator, canceling out its size advantage.

AMSGrad also tracks the running maximum of the second moment estimate, $s_t=\max(s_{t-1},v_t)$, and uses it to compute the denominator. That keeps the denominator from shrinking immediately on the next two steps. In this example, the algorithm heads for the correct endpoint.

## Further thoughts

**At low precision, how small a change can the two moving averages retain?** Storing two extra FP32 values per parameter takes 8 bytes. Compared with a single BF16 weight, those values take up 4 times as much space. But if we write the second moment back to BF16 with $\beta_2=0.999$, the increment $0.001(g_t^2-v_{t-1})$ may be small enough to round away. I'd like to vary storage and computation precision independently and count how often an update leaves the stored value unchanged. For related work, see [8-bit Optimizers via Block-wise Quantization](https://arxiv.org/abs/2110.02861).

**Does a faster drop in training loss translate into better test performance?** [Wilson et al.](https://arxiv.org/abs/1705.08292) studied differences in generalization between adaptive optimizers and SGD. Among the fixed-rate runs in this MNIST experiment, RMSProp had the lowest training NLL and AdaDelta had the lowest test NLL. Next, I'd like to try a small ResNet on CIFAR-10, give each optimizer the same tuning budget, add learning rate decay, and track both training loss and test accuracy across several random seeds.

**What happens if we average the parameters as well as the gradients?** GoogLeNet used Polyak averaging, and the Adam paper discusses keeping an exponential moving average of the parameters. Both methods combine several points along the training trajectory. Momentum averages the gradients we observed at those points. The simplest comparison would be to evaluate the final parameters and the moving average of the parameters from the same training run.

If I could follow up on just one question, I'd pick Experiment C. Before rereading the Adam paper, I thought testing bias correction would be easy. I'd turn it off and see whether the loss went up. It took a sweep over learning rates to realize I was asking two questions.

**If I keep the learning rate fixed and change $\beta_2$, can I still train the model well? If I get to retune the learning rate, how well can I do in the end?**

In my experiments, the benefits of bias correction showed up more clearly in the answer to the first question. The next time I read that an optimizer is “insensitive to hyperparameters,” I'll check the range of learning rates the authors tried before I look at their best curve.

Further reading · Zhewei Huang (hzwer), [Large models 60 · An introduction to optimizers from SGD and Adam to Muon](https://zhuanlan.zhihu.com/p/1951321670942986841)
