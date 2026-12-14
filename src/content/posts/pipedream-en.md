---
title: "Revisiting PipeDream: From 1F1B to Gradient Staleness"
description: "Which weights does a mini-batch read, and which does it update? I follow one mini-batch through a two-GPU pipeline, then use a simple quadratic to show how a one-step delay can produce a six-step cycle."
publishedAt: "2026-12-14T12:27:49-06:00"
category: Paper Reading
categories: []
tags: [MLSys, Pipeline Parallelism, Distributed Training]
language: en
translationKey: revisiting-pipedream
draft: false
showCitation: true
cardImage: https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120650-5fe2d1b7791c.png
cardImageFit: contain
---

**SOSP 2019** · [PipeDream: Generalized Pipeline Parallelism for DNN Training](https://www.microsoft.com/en-us/research/publication/pipedream-generalized-pipeline-parallelism-for-dnn-training/)

**arXiv 2018** · [PipeDream: Fast and Efficient Pipeline Parallel DNN Training](https://arxiv.org/pdf/1806.03377)

[Large-Scale Machine Learning Reading List](https://www.haibinlaiblog.top/posts/large-scale-machine-learning-reading-list/)

PipeDream helped lay the groundwork for training deep networks with pipeline parallelism (PP). What I find most interesting about the paper is how a question about keeping GPUs busy leads straight to a question about optimization.

The basic idea should sound familiar if you’ve ever seen a five-stage CPU pipeline. Break the work into stages, then let each stage process a different input. Whether that pays off depends on how much work there is. Split a small model across too many devices and you can easily spend more time communicating than computing.

In the AlexNet era, the pressing problem was how to get through a large dataset. Much of the discussion revolved around data parallelism (DP) and parameter servers. As networks grew deeper, especially with models like ResNet, it became increasingly useful to split the model itself across devices. Tensor parallelism (TP) splits the work within a layer. Depth presents a different problem. Once the early layers finish their forward pass, their activations sit in GPU memory while the later layers run. They stay there until the backward pass makes its way back.

That’s one reason I like to think about pipeline scheduling in terms of memory. How soon can we free those activations? We’ll see the difference a schedule can make with just two GPUs.

There’s a practical angle here, too. Consider a large training run with PP = 2, TP = 8, and DP = 64. Each model replica spans 16 GPUs. Data parallelism accounts for the remaining factor of 64. That makes me wonder how much of the work on a training engine you can do with 16 to 64 GPUs before scaling out across replicas. It might also explain why some infrastructure teams have surprisingly few GPUs of their own given the size of the jobs they support.

> Although data-parallel training works well with some popular models that have high computation-to-communication ratios, two important trends threaten its efficacy. First, growing model sizes increase per aggregation communication. Indeed, some widely-used models are large enough that the communication overheads already eclipse computation time, limiting scaling and dominating total training time (e.g., up to 85% of training time for VGG-16 [36]). Second, rapid increases in GPU compute capacity further shift the bottleneck of training towards communication across models. Our results show these effects quantitatively (Figure 1) for three generations of NVIDIA GPUs (Kepler, Pascal, and Volta), across five different DNN models.

Two trends stood out to the authors.

- **Models were getting larger.** Each round of gradient synchronization had to move more data.
- **GPUs were getting faster.** Less time went into computation, so communication took up a larger share of each step.

For VGG-16, the authors found that communication could account for **up to 85% of training time**. Could they get away with sending less data?

> However, even though model parallelism enables training of very large models, traditional model parallelism can lead to severe underutilization of compute resources since it either actively uses only one worker at a time (if each layer is assigned to a worker) or cannot overlap computation and communication (if each layer is partitioned). In addition, determining how best to partition a DNN model among workers is a challenging task even for the most experienced machine learning practitioners [30], often leading to additional inefficiency.

> Goyal et al. [14] uses more efficient implementations of all_reduce, like the recursive halving-and-doubling algorithm and the bucket algorithm to reduce the amount of data being sent over the network [39]. Others have explored techniques from the HPC literature to reduce the overhead of communication [2, 41]. But all these reduction approaches still involve synchronous communication patterns, resulting in smaller network stalls that only slightly alleviate the communication bottleneck introduced due to ever growing model sizes and faster compute capabilities.

The simplest form of model parallelism (MP) assigns successive layers to different GPUs. That cuts the memory each GPU needs to hold the model, but if one batch moves through the layers alone, most of the GPUs spend most of their time waiting. The authors wanted to overlap communication with computation, as in the second timeline below.

```text
Synchronous data parallelism

Compute  [Forward][Backward]      [Forward][Backward]
Comm                        [Sync]
                            ↑ GPUs wait

An ideal pipeline

Compute  [Compute 1][Compute 2][Compute 3][Compute 4]
Comm                [Send 1]   [Send 2]   [Send 3]
                    ↑ Send while computing
```

<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem;align-items:start">
  <figure data-paper-figure>
    <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/pipedream/figure-2-data-parallelism-141294fcb363.png" alt="Four workers each hold a full copy of the network. Parameter synchronization leaves a gap between successive rounds of computation.">
  </figure>
  <figure data-paper-figure>
    <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/pipedream/figure-4-pipeline-parallelism-c25760d1c9a3.png" alt="Four workers each hold a different set of layers. Adjacent stages exchange activations and gradients in the background.">
  </figure>
</div>

The next two figures show what that looks like across four workers.

In **layer-wise model parallelism**, follow one batch all the way forward and back. Look at how much of each row is empty.

<figure data-paper-figure>
  <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120709-7f5ff91c1299.png" alt="The blue forward blocks of a single batch cross four workers in sequence. The green backward blocks then travel in the opposite direction.">
</figure>

With **pipeline parallelism**, several batches are in flight at once. Pipelining became so common that when people talk about splitting a model by layer, they often take the pipeline for granted.

<figure data-paper-figure>
  <img src="https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/misc/paste-20261214-120650-5fe2d1b7791c.png" alt="After warmup, all four workers in PipeDream interleave forward and backward passes for different batches, filling the idle gaps.">
</figure>

I also liked that the authors used the bulk synchronous parallel (BSP) model to explain their design. I wrote about BSP in [PRAM, BSP, and LogP](https://www.haibinlaiblog.top/posts/pram-bsp-logp-model/).

Three questions follow naturally from those timelines.

- **1F1B.** How do we keep the GPUs busy?
- **Weight stashing.** Once several batches are in flight, how do we make sure we’re computing the right gradient?
- **Gradient staleness.** Even if the gradient is correct, what if it’s already out of date by the time we use it?

I think the best way to understand PipeDream is to work through these questions in the order the authors faced them. The first two are systems questions. The third takes us into the mathematics of optimization.

Let’s start with the smallest example that exposes all three.

## 1. One forward, one backward (1F1B)

Suppose we split a four-layer network across two GPUs.

```text
                 Forward
          ────────────────────→

 Input → [Layers 1–2] → [Layers 3–4] → Loss
            GPU 0          GPU 1

          ←────────────────────
                 Backward
```

Each GPU runs one pipeline stage.

- Stage 0 runs layers 1 and 2.
- Stage 1 runs layers 3 and 4.

We have four mini-batches, numbered 1 through 4.

I’ll write $F_i$ for the forward pass of mini-batch $i$ on a stage and $B_i$ for its backward pass.

### One batch at a time

Assume that each forward or backward pass on a stage takes one unit of time. For now, ignore communication costs.

```text
Time →  1  2  3  4  5  6  7  8

GPU 0  F1  ·  · B1 F2  ·  · B2
GPU 1   · F1 B1  ·  · F2 B2  ·
```

A dot (`·`) marks an idle GPU.

Each GPU spends half its time waiting for the other one. We call those gaps **pipeline bubbles**. Look at time step 2. GPU 1 is working on the first mini-batch. What’s stopping GPU 0 from starting the second?

### Run all the forward passes first

One natural schedule is to send all four mini-batches forward, then run the backward passes in reverse order.

```text
Time →  1  2  3  4  5  6  7  8  9 10

GPU 0  F1 F2 F3 F4  ·  · B4 B3 B2 B1
GPU 1   · F1 F2 F3 F4 B4 B3 B2 B1  ·
```

This is **all forward, all backward (AFAB)**, the basic schedule behind GPipe. Each GPU now works for eight of the ten time steps. Utilization has gone from 50% to 80%. What did that cost us?

Backpropagation needs intermediate results from the forward pass. Suppose those **activations** occupy 1 GB per mini-batch on each stage. Watch GPU 0’s memory as it completes the four forward passes.

```text
F1 → Save activations for batch 1    1 GB in use
F2 → Save activations for batch 2    2 GB in use
F3 → Save activations for batch 3    3 GB in use
F4 → Save activations for batch 4    4 GB in use
```

GPU 0 has to wait until the backward passes begin before it can start freeing that memory. What if there were 128 mini-batches? Unless we recompute activations, memory use grows linearly with the number of batches. If the backward pass frees memory, why wait so long to run it?

### The 1F1B schedule

Once the pipeline warms up, PipeDream alternates one forward pass with one backward pass.

```text
Time →  1  2  3  4  5  6  7  8  9 10

GPU 0  F1 F2  · B1 F3 B2 F4 B3  · B4
GPU 1   · F1 B1 F2 B2 F3 B3 F4 B4  ·
```

Skipping the idle slots, GPU 0 executes the following sequence.

$$
F_1{\rightarrow} F_2{\rightarrow} B_1 {\rightarrow} F_3{\rightarrow} B_2 {\rightarrow} F_4{\rightarrow} B_3{\rightarrow} B_4
$$

Here’s what GPU 0 still has to keep in memory after each operation.

| Operation | Batches with saved activations | Memory in use |
|---|---|---:|
|F1|1|1 GB|
| F2 | 1, 2 | 2 GB |
|B1|2|1 GB|
| F3 | 2, 3 | 2 GB |
|B2|3|1 GB|
| F4 | 3, 4 | 2 GB |
|B3|4|1 GB|
| B4 | None | 0 GB |

Peak activation memory drops from 4 GB to 2 GB. We can keep feeding mini-batches into this pipeline and the peak will stay at 2 GB. For a simple pipeline with $P$ stages and $M$ mini-batches, the two schedules have the following memory costs without recomputation.

| Schedule | Peak activation storage per stage |
|---|---|
|AFAB|$O(M)$|
| 1F1B | $O(P)$ for $M\geq P$ |

Look back at the last two timelines. **Both schedules took ten time steps** to process four mini-batches. The gain here comes from keeping fewer sets of activations alive at once. The original PipeDream also keeps feeding in new mini-batches so that it can update weights without draining the pipeline each time. That distinction will matter later. The 1F1B schedule itself just tells us when to run each pass.

## 2. Weight stashing

Let the initial weights be $\theta_0$. Suppose GPU 0 updates its weights as soon as it finishes each backward pass. Here are the first eight time steps from its point of view, with the idle slot omitted.

| Time step | Operation | Current weights |
| --- | --- | ------------------------------- |
| 1   | F1  | $\theta_0$                    |
| 2   | F2  | $\theta_0$                    |
| 4   | B1  | $\theta_0\rightarrow\theta_1$ |
| 5   | F3  | $\theta_1$                    |
| 6   | B2  | $\theta_1\rightarrow\theta_2$ |
| 7   | F4  | $\theta_2$                    |
| 8   | B3  | $\theta_2\rightarrow\theta_3$ |

Keep an eye on **mini-batch 2**.

At time step 2, its forward pass uses

$$
\theta_0
$$

By the time its backward pass starts at step 6, mini-batch 1 has already updated the weights to

$$
\theta_1
$$

Can we just use the new weights? Let’s work through the derivatives.

### Why do the forward and backward passes need the same weights?

Take a two-layer network. I’ll leave out the activation functions to keep the algebra simple. The first layer computes the hidden state

$$
h=W_1x
$$

The second layer produces the prediction

$$
\hat y=W_2h
$$

We use the squared error loss

$$
L=\frac12\|\hat y-y\|^2
$$

Applying the chain rule to each weight matrix gives

$$
\frac{\partial L}{\partial W_2} =(\hat y-y)h^T
$$

$$
\frac{\partial L}{\partial W_1} =W_2^T(\hat y-y)x^T
$$

Suppose the forward pass used the original weights

$$
W_1^{(0)},W_2^{(0)}
$$

Then it produced the prediction

$$
\hat y^{(0)}=W_2^{(0)}W_1^{(0)}x
$$

The gradient with respect to the first layer is

$$
\boxed{ \frac{\partial L}{\partial W_1} = (W_2^{(0)})^T(\hat y^{(0)}-y)x^T }
$$

Now suppose another batch updates $W_2$ to $W_2^{(1)}$ before the backward pass begins. If we read the current weights, we get

$$
\boxed{ \tilde g= (W_2^{(1)})^T(\hat y^{(0)}-y)x^T }
$$

Look at the superscripts. The prediction $\hat y^{(0)}$ comes from the old weights. The matrix that carries the error back through the second layer comes from the new weights.

We’ve mixed two versions of the model in one derivative. The backward pass no longer differentiates the computation we actually ran.

### How PipeDream keeps the versions straight

What if we kept a copy of the weights that each batch used on the way forward, just long enough to run its backward pass?

That’s **weight stashing**. Here I’ve numbered GPU 0’s operations consecutively, skipping idle time.

| Operation number | Pass | Version read | Latest version afterward |
| --- | --- | --- | --- |
| t1 | F1 | θ₀ | θ₀ |
| t2 | F2 | θ₀ | θ₀ |
| t3 | B1 | θ₀ | θ₁ |
| t4 | F3 | θ₁ | θ₁ |
| t5 | B2 | θ₀ | θ₂ |
| t6 | F4 | θ₂ | θ₂ |
| t7 | B3 | θ₁ | θ₃ |

Each stage does the following for every mini-batch.

1. Record the weight version used in the forward pass.
2. Retrieve that version when the backward pass begins.
3. Use it to compute the gradient.
4. Apply the gradient to the **latest** weights.
5. Release the old version once no batch needs it.

In pseudocode, the distinction between the weights we read and the weights we update is easy to see.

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

In practice, batches that use the same version can share one copy.

This reminds me of **multiversion concurrency control (MVCC)** in databases. Concurrent tasks can each read a consistent version of the data without waiting for every other task to finish. The trade-off in PipeDream is the GPU memory needed to keep several versions of the weights around.

## 3. How does vertical sync align versions across stages?

Weight stashing gives each batch the same weights on the way forward and back within a stage. What happens as the batch moves from one stage to the next?

Go back to Figure 8 in the paper and follow the blue 5. When batch 5 reaches the first worker, only batch 1 has finished its backward pass there. By the time batch 5 reaches the second worker, batch 2 has already updated that worker’s weights. The closer we get to the output, the more updates have finished.

To match the paper’s notation, I’ll number the stages 1 through 4. Let $W_j^{(k)}$ be the weights on stage $j$ after $k$ updates. Each entry below is the version batch 5 uses for both its forward and backward passes on that stage.

| Stage | Weight stashing alone | With vertical sync |
| :---: | :---: | :---: |
| 1 | $W_1^{(1)}$ | $W_1^{(1)}$ |
| 2 | $W_2^{(2)}$ | $W_2^{(1)}$ |
| 3 | $W_3^{(3)}$ | $W_3^{(1)}$ |
| 4 | $W_4^{(4)}$ | $W_4^{(1)}$ |

With weight stashing alone, batch 5 goes through the model

$$
\tilde\theta=\bigl(W_1^{(1)},W_2^{(2)},W_3^{(3)},W_4^{(4)}\bigr).
$$

The gradient at this mixed parameter vector is perfectly well defined. But the vector may never have existed as a complete model after any one synchronous update.

With **vertical sync**, each batch carries the version number it saw at the input stage. Batch 5 arrives at each subsequent stage tagged with version 1, so every stage retrieves version 1 of its own weights.

The authors report in [Section 3.4 and footnote 4 of the preprint](https://arxiv.org/pdf/1806.03377#page=8) that vertical sync made little difference in their experiments and required extra bookkeeping at every stage. PipeDream uses weight stashing alone by default.

## 4. How useful is a stale gradient?

Look at $B_2$ again. We computed the gradient at $\theta_0$ and used it to update $\theta_1$. Even if vertical sync gets every stage to read the same old version, that gap is still there.

### Writing down the delay

For now, suppose every parameter has the same delay of $\tau$ steps. Here $t$ counts parameter updates. Ordinary gradient descent uses the gradient at our current position to choose the next step.

$$
\theta_{t+1}=\theta_t-\eta\nabla L(\theta_t)
$$

With a delay, we take a step from our current position using a gradient evaluated earlier.

$$
\boxed{\theta_{t+1}=\theta_t-\eta\nabla L(\theta_{t-\tau})}
$$

| Delay $\tau$ | Where we evaluate the gradient | Where the step begins |
| ---: | :---: | :---: |
| 0 | $\theta_t$ | $\theta_t$ |
| 1 | $\theta_{t-1}$ | $\theta_t$ |
| 2 | $\theta_{t-2}$ | $\theta_t$ |
| 3 | $\theta_{t-3}$ | $\theta_t$ |

Imagine driving with a windshield that shows you the road as it looked three seconds ago. You might judge that bend perfectly and still turn the wheel at exactly the wrong moment.

### A one-dimensional experiment

Remember the quadratic we used when we talked about dynamical systems?

$$
L(x)=\frac{1}{2}x^2,\qquad L'(x)=x,\qquad x^*=0
$$

Start at $x_0=10$ and set the learning rate to $\eta=1$.

**Without delay**, one step takes us straight to the minimum.

$$
x_{t+1}=x_t-x_t=0
$$

**With a one-step delay**, initialize the history to $x_{-1}=x_0=10$. The update becomes

$$
x_{t+1}=x_t-x_{t-1}.
$$

| $t$ | Current value $x_t$ | Gradient $x_{t-1}$ | Next value $x_{t+1}$ |
| ---: | ---: | ---: | ---: |
| 0 | $10$ | $10$ | $0$ |
| 1 | $0$ | $10$ | $-10$ |
| 2 | $-10$ | $0$ | $-10$ |
| 3 | $-10$ | $-10$ | $0$ |
| 4 | $0$ | $-10$ | $10$ |
| 5 | $10$ | $0$ | $10$ |
| 6 | $10$ | $10$ | $0$ |

Look at the row for $t=1$. We’ve already reached the minimum at $0$. Then a gradient of $10$ arrives. We take another step and land at $-10$.

$$
\underbrace{10,\,0,\,-10,\,-10,\,0,\,10}_{\text{one period}},\;10,\,0,\,\ldots
$$

After six steps, $(x_5,x_6)=(10,10)$. That’s exactly the initial state $(x_{-1},x_0)$, so we’re about to repeat the same six steps.

**A delay of just one step turned an algorithm that converged in a single update into a system that oscillates forever.**

## 5. How does delay change the range of stable learning rates?

Let’s stick with the same quadratic but leave $\eta$ as a variable. For which learning rates do the iterates converge to zero from any initial history?

### No delay

Every step multiplies $x_t$ by the same factor.

$$
x_{t+1}=(1-\eta)x_t
$$

We get convergence precisely when

$$
\lvert 1-\eta\rvert<1
\quad\Longleftrightarrow\quad
\boxed{0<\eta<2}.
$$

### A one-step delay

The recurrence $x_{t+1}=x_t-\eta x_{t-1}$ is a second-order linear difference equation. In matrix form, it becomes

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

The system is asymptotically stable if and only if every eigenvalue of $A$ lies strictly inside the unit circle. The characteristic equation and its two roots are

$$
\begin{aligned}
\lambda^2-\lambda+\eta &= 0,\\
\lambda_{1,2} &= \frac{1\pm\sqrt{1-4\eta}}{2}.
\end{aligned}
$$

- For $0<\eta\leq 1/4$, both roots are real and lie in $(0,1)$.
- For $\eta>1/4$, the roots form a complex conjugate pair. Their product is $\eta$, so each has magnitude $\sqrt{\eta}$. Both lie inside the unit circle when $\eta<1$.

Together, these cases give the stability interval for positive learning rates.

$$
\boxed{0<\eta<1}.
$$

A one-step delay cuts the width of the interval in half. Our choice of $\eta=1$ in the experiment put us right on the boundary. The two roots are $e^{\pm i\pi/3}$. Raise either one to the sixth power and you get 1. That’s where the six-step cycle comes from.

### Any fixed delay

Fix a nonnegative integer $\tau$ and consider the recurrence

$$
x_{t+1}=x_t-\eta x_{t-\tau}.
$$

Substituting $x_t=\lambda^t$ gives the characteristic equation

$$
\lambda^{\tau+1}-\lambda^\tau+\eta=0.
$$

Start with a small positive learning rate and gradually increase it. When does a root first touch the unit circle? Set $\lambda=e^{i\varphi}$, where $0<\varphi<2\pi$, and rearrange the characteristic equation.

$$
\begin{aligned}
\eta
&=\lambda^\tau(1-\lambda)\\
&=2\sin\frac{\varphi}{2}\,
e^{i\left((\tau+\frac12)\varphi-\frac{\pi}{2}\right)}.
\end{aligned}
$$

Since $\eta$ is real and positive, the phase of the exponential must be an integer multiple of $2\pi$. The crossings closest to $1$ occur at $\varphi=\pi/(2\tau+1)$ and its conjugate angle. Substituting back gives the stability interval for this one-dimensional quadratic.

$$
\boxed{0<\eta<2\sin\left(\frac{\pi}{4\tau+2}\right)}
$$

| Gradient delay $\tau$ | Upper limit $\eta_{\max}$ (approx.) |
| ---: | ---: |
| 0 | 2.000 |
| 1 | 1.000 |
| 2 | 0.618 |
| 3 | 0.445 |
| 4 | 0.347 |
| 8 | 0.185 |
| 16 | 0.095 |
| 32 | 0.048 |

For large $\tau$, we can use $\sin u\sim u$ as $u\to 0$ to obtain

$$
\eta_{\max}\sim\frac{\pi}{2\tau+1}\sim\frac{\pi}{2\tau}.
$$

In this simplified model, once the delay is large, doubling it roughly halves the upper limit on the learning rate.

> This derivation assumes a one-dimensional quadratic and a fixed delay. The PipeDream paper makes no such convergence claim for deep networks in general. For more on when the characteristic roots reach the unit circle, see [Appendix B of *At Stability’s Edge*](https://arxiv.org/pdf/1909.12340#page=13).

## 6. How does PipeDream handle gradient staleness?

Back to PipeDream. Its schedule limits the number of batches in flight at once. That makes the delay predictable.

Suppose the pipeline has $n$ stages and $\theta_t=(W_1^{(t)},\ldots,W_n^{(t)})$. Let $L_t$ denote the loss for the batch whose gradient we’re about to apply. In the ideal linear pipeline described in [Section 3.4 of the paper](https://arxiv.org/pdf/1806.03377#page=8), weight stashing alone leaves stage $j$ reading weights that are $n-j$ updates behind. Write $\tilde\theta_t$ for the vector of weights the batch actually used. The update takes the form

$$
\begin{aligned}
\tilde\theta_t
&=\bigl(W_1^{(t-n+1)},W_2^{(t-n+2)},\ldots,W_n^{(t)}\bigr),\\
\theta_{t+1}
&=\theta_t-\eta\nabla L_t(\tilde\theta_t).
\end{aligned}
$$

Set $t=4$ in our four-stage example. We’re back to batch 5 in Figure 8.

| Stage | Weight version | At $t=4$ | Delay in steps |
| :---: | :---: | :---: | ---: |
| 1 | $W_1^{(t-3)}$ | $W_1^{(1)}$ | 3 |
| 2 | $W_2^{(t-2)}$ | $W_2^{(2)}$ | 2 |
| 3 | $W_3^{(t-1)}$ | $W_3^{(3)}$ | 1 |
| 4 | $W_4^{(t)}$ | $W_4^{(4)}$ | 0 |

The closer a stage is to the input, the farther the gradient has to travel to get back to it, and the longer the delay. Turn on vertical sync and all stages use the version that the input stage saw. The update becomes

$$
\boxed{\theta_{t+1}=\theta_t-\eta\nabla L_t(\theta_{t-n+1})}.
$$

In our four-stage example, even the output stage, which had zero delay, now uses weights from three updates ago. **The versions line up across stages. The gradient is still stale.**

We could try a smaller learning rate, a shallower pipeline, or fewer batches in flight. We could also use a synchronous pipeline and wait for every micro-batch in the current iteration to finish backpropagation before we update any weights.

It’s easy to conflate two decisions here. **1F1B determines the order of the forward and backward passes. The optimizer updates the weights when we tell it to step.** We can run a 1F1B schedule, accumulate gradients throughout an iteration, and take one optimizer step at the end. That gives us the update rule of synchronous SGD.

## 7. Do busier GPUs mean faster training?

Let’s follow mini-batch 2 again and put the pieces together.

- We ran $F_2$ early to keep GPU 0 busy. Once the gradient came back, 1F1B let us run $B_2$ promptly and free the activations.
- Mini-batch 1 had already updated the weights. Weight stashing let $B_2$ retrieve the weights that $F_2$ used. Vertical sync would also let us align the version numbers across stages.
- We applied the gradient to the latest weights. How useful it was depended on how far the model had moved while we waited for the gradient to come back.

For me, one equation captures the most interesting question in PipeDream. Pick a target accuracy. Let $N$ be the number of iterations it takes to reach that target and $\bar T_{\mathrm{iter}}$ the average time per iteration.

$$
\boxed{
T_{\mathrm{train}}
=\underbrace{\bar T_{\mathrm{iter}}}_{\text{system efficiency}}
\times\underbrace{N}_{\text{statistical efficiency}}
}
$$

Pipelining can cut the average time per iteration. Stale gradients can increase the number of iterations we need to reach the target.

Suppose we process the same amount of data per iteration in both systems. Our new system doubles throughput but needs three times as many iterations to reach the same accuracy. Training now takes $3/2$ as long. We’ve made the GPUs twice as fast at processing examples and spent 50% more time training the model.

That trade-off between system efficiency and statistical efficiency is one of the central questions in ML systems. Once I’ve seen the GPU utilization, throughput, and FLOPS numbers, I still want to ask, **how long did it take to train the model to the same accuracy?**

## 8. PipeDream-Flush and interleaved 1F1B

When people use pipeline parallelism to train large language models, three ideas often appear together.

**Synchronous pipeline parallelism + a 1F1B schedule + gradient accumulation.**

Two examples are **PipeDream-Flush** and **interleaved 1F1B**.

The asynchronous updates in the original PipeDream have seen much less use in large language model training. Consider what happens to weight stashing at that scale.

For a model with 70 billion parameters, one copy of the weights in BF16 already takes about 140 GB across all the devices. Keeping several older versions adds to the memory bill. Stale gradients also make the optimizer harder to tune.

Many training systems therefore accept some pipeline bubbles in exchange for synchronous updates.

### Which schedules do training systems use?

| System | Supported or common schedules | Typical updates |
| --- | --- | --- |
| GPipe | All forward, all backward | Synchronous |
| Original PipeDream | 1F1B | Asynchronous |
| PipeDream-Flush | 1F1B | Synchronous |
| Megatron-LM | 1F1B, interleaved 1F1B | Synchronous |
| DeepSpeed | 1F1B | Synchronous |
| PyTorch pipelining | GPipe, 1F1B, interleaved 1F1B, and others | Usually synchronous |

For implementation details, see the documentation for [Megatron Core](https://docs.nvidia.com/megatron-core/developer-guide/0.15.0/apidocs/core/core.pipeline_parallel.schedules.html), [DeepSpeed](https://deepspeed.readthedocs.io/en/latest/pipeline.html), and [PyTorch](https://docs.pytorch.org/docs/main/distributed/pipelining.html).

### How does PipeDream-Flush work?

Take a batch of 512 examples and split it into four micro-batches of 128 examples each.

Run them through the same two-GPU pipeline as before. Watch the weight versions as each GPU finishes a backward pass.

<script type="module" src="../../interactive/pipedream/pipeline.js"></script>

<pd-lab scene="schedule" id="pipedream-flush">
  <p>GPU 0 finishes its backward passes at T4, T6, T8, and T10. GPU 1 finishes at T3, T5, T7, and T9. PipeDream-Flush waits until the end of T10 to update both stages together.</p>
</pd-lab>

Each backward pass computes and accumulates a gradient. The weights stay fixed until all four micro-batches finish.

For equal-sized micro-batches, let $L_i$ be the mean loss on micro-batch $i$. The optimizer takes one step using the average of their gradients.

$$
\begin{aligned}
g_i &= \nabla L_i(\theta_0),\quad i=1,2,3,4\\
g &= \frac{g_1+g_2+g_3+g_4}{4}\\
\theta_1 &= \operatorname{Optimizer}(\theta_0,g)
\end{aligned}
$$

The pseudocode makes the timing of that step explicit.

```python
optimizer.zero_grad()

for micro_batch in batch:
    loss = model(micro_batch)
    loss = loss / num_micro_batches
    loss.backward()  # Accumulate gradients

optimizer.step()     # Update all stages once
```

The code shows the order of accumulation and the update. On the GPUs, the scheduler interleaves forward and backward passes according to 1F1B.

With SGD, this gives the same mathematical update as ordinary mini-batch SGD, assuming the loss decomposes over the examples and all other computation is the same.

### How can we shrink the bubbles in a synchronous pipeline?

This is where **interleaved 1F1B** comes in.

Imagine a 16-layer network on four GPUs.

With standard 1F1B, each GPU gets four consecutive layers. With interleaving, each GPU owns several **model chunks** at different depths. GPU 0 might run layers 1–2, pass the activations through GPUs 1, 2, and 3, then take them back to run layers 9–10.

This arrangement is also called **virtual pipeline parallelism (VPP)**.

<pd-lab scene="chunks" id="interleaved-1f1b">
  <p>With standard 1F1B, a forward pass follows GPU 0 → 1 → 2 → 3. With two virtual stages per GPU, the same micro-batch makes that trip twice.</p>
</pd-lab>

To quantify the difference, we need three numbers.

- $p$ is the number of physical pipeline stages.
- $m$ is the number of micro-batches.
- $v$ is the number of virtual stages per GPU.

For a perfectly balanced pipeline, the ratio of bubble time to useful compute time under standard 1F1B is

$$
\frac{t_{\text{bubble}}}{t_{\text{compute}}}=\frac{p-1}{m}
$$

Interleaved 1F1B can bring that ratio down to

$$
\boxed{
\frac{t_{\text{bubble}}}{t_{\text{compute}}}
=\frac{p-1}{mv}
}
$$

The trade-off is more frequent communication between GPUs.

### What I’d read next

[**Efficient Large-Scale Language Model Training on GPU Clusters Using Megatron-LM**](https://arxiv.org/pdf/2104.04473) — 2021

I’d pay particular attention to Section 2.2 and Figures 3 and 4.

The Megatron-LM paper shows how to shrink pipeline bubbles through interleaving while preserving the optimizer’s update rule. It’s also a good introduction to the three dimensions of parallelism in large model training (DP + TP + PP).

The progression from GPipe to PipeDream, PipeDream-Flush, and Megatron-LM’s interleaved 1F1B continues with [Zero Bubble Pipeline Parallelism](https://arxiv.org/abs/2401.10241). It splits the backward pass into smaller pieces so the scheduler can fit some of that work into the remaining gaps.

**How much more can we get out of the hardware by reordering the computation while keeping the optimization algorithm intact?**

I have to admit, it still bothers me when two schedules give different answers on paper.

## 9. Does pipeline parallelism change the gradient?

**It can. The answer depends on when the pipeline updates the weights.**

We just saw a synchronous pipeline. **It reorders the computation and preserves the mathematical gradient.**

In the original PipeDream, each stage updates its own weights as soon as it finishes the backward pass for a mini-batch.

Let’s use the simplifying assumption that all parameters have the same delay $\tau$. Put the two gradients side by side.

$$
\begin{aligned}
g_t^{\text{SGD}} &= \nabla L_t(\theta_t),\\
g_t^{\text{PP}}  &= \nabla L_t(\theta_{t-\tau}).
\end{aligned}
$$

In general, those gradients differ.

Take the simplest possible loss.

$$
L(\theta)=\frac12\theta^2
$$

Suppose the current parameter is 3, the old value was 5, and the learning rate is 0.1.

<pd-lab scene="gradient" id="gradient-step">
  <p>Ordinary SGD uses a gradient of 3 and moves from 3 to 2.7. Asynchronous pipeline parallelism uses a gradient of 5 and moves from 3 to 2.5.</p>
</pd-lab>

**This form of pipelining changes the gradient we actually apply, and with it the path the model takes through parameter space.**

| Parallelization scheme | Does it change the mathematical gradient? |
| --- | --- |
| Synchronous data parallelism | No |
| Tensor parallelism | No |
| GPipe | No |
| Synchronous 1F1B | No |
| Original PipeDream | **Yes** |
| PipeDream with vertical sync | **Yes. The delay remains.** |

This comparison assumes the same effective batch, model, and computation, and ignores floating-point roundoff.

When I look at a new pipeline schedule, I ask one question first. **Can the weights change while we’re still computing the gradient for a batch?**

**1F1B schedules the work. Weight stashing keeps the versions consistent. The timing of `optimizer.step()` helps determine which optimization algorithm we’re running.**

## 10. How PipeDream updates the weights

Here’s the key to following an update in PipeDream. **Each stage can update its own weights as soon as it finishes its part of backpropagation. It doesn’t have to wait for the gradient to travel all the way back through the network.**

Split the network into two stages again.

$$
\hat y=f_2(f_1(x;W_1);W_2)
$$

GPU 0 holds $W_1$ and GPU 1 holds $W_2$.

We’ll use SGD, 1F1B, and weight stashing, with vertical sync turned off.

<pd-lab scene="versions" id="weight-stashing">
  <p>At T3, GPU 1 updates W₂. At T6, GPU 0 retrieves the earlier version of W₁ to compute the gradient, then applies that gradient to the latest version of W₁.</p>
</pd-lab>

Let’s slow down and watch the first six time steps.

### T1–T2. Two mini-batches enter the pipeline

GPU 0 runs two forward passes in a row. Both use $W_1^{(0)}$.

$$
\begin{aligned}
h_1 &= f_1(x_1;W_1^{(0)}),\\
h_2 &= f_1(x_2;W_1^{(0)}).
\end{aligned}
$$

Meanwhile, at T2, GPU 1 receives $h_1$, computes $\hat y_1=f_2(h_1;W_2^{(0)})$, and evaluates the loss $L_1$.

### T3. GPU 1 runs B1 and updates its weights immediately

GPU 1 computes two gradients. It uses one to update its own weights and sends the other back to GPU 0.

$$
g_{W_2}^{(1)}=\frac{\partial L_1}{\partial W_2^{(0)}},
\qquad
\delta_1=\frac{\partial L_1}{\partial h_1}
$$

$$
W_2^{(1)}=W_2^{(0)}-\eta g_{W_2}^{(1)}
$$

**GPU 0 hasn’t even finished the first backward pass yet.** The latest weights across the two stages are already $(W_1^{(0)}, W_2^{(1)})$.

### T4. GPU 0 runs B1 while GPU 1 runs F2

GPU 0 receives $\delta_1$, applies the chain rule to compute the gradient with respect to its own weights, and updates them.

$$
\begin{aligned}
g_{W_1}^{(1)}
&=\left(\frac{\partial h_1}{\partial W_1^{(0)}}\right)^{\!T}\delta_1,\\
W_1^{(1)}&=W_1^{(0)}-\eta g_{W_1}^{(1)}.
\end{aligned}
$$

Meanwhile, GPU 1 has started work on the second mini-batch.

Look at the version it reads. GPU 1 has already updated its weights to $W_2^{(1)}$, so it computes

$$
\hat y_2=f_2(h_2;W_2^{(1)})
$$

But GPU 0 computed $h_2$ back at T2, when it was still using $W_1^{(0)}$.

Put those two observations together and we get the actual model that mini-batch 2 passed through.

$$
\boxed{\theta_{\text{batch 2}}=(W_1^{(0)},W_2^{(1)})}
$$

### T5–T6. The gradient for mini-batch 2 comes back

At T5, GPU 1 finishes $B_2$, updates $W_2$, and sends the activation gradient $\delta_2$ back to GPU 0.

**Pause at T6. Which version should GPU 0 read?**

Its latest weights are $W_1^{(1)}$.

The forward pass for mini-batch 2 used $W_1^{(0)}$.

GPU 0 retrieves the old version from its stash to compute the gradient, then applies that gradient to the **latest weights**.

$$
\boxed{
\begin{aligned}
W_1^{(2)} &= \underbrace{W_1^{(1)}}_{\text{latest weights}}\\
&\quad -\eta\underbrace{\nabla_{W_1}L_2(W_1^{(0)},W_2^{(1)})}_{\text{gradient at the stashed weights}}
\end{aligned}
}
$$

That’s exactly where gradient staleness enters the update.

### Putting the two stages together

Write out both stages’ updates for mini-batch 2. In ordinary SGD, both layers use the weights from the end of the first update.

$$
\theta^{(2)}=\theta^{(1)}
-\eta\nabla L_2(W_1^{(1)},W_2^{(1)})
$$

PipeDream evaluates the gradient at the versions that mini-batch 2 actually saw on the forward pass.

$$
\theta^{(2)}=\theta^{(1)}
-\eta\nabla L_2({\color{#d45735}W_1^{(0)}},W_2^{(1)})
$$

The first stage is one update behind. Extend the same argument to four stages and you get the delays of 3, 2, 1, and 0 from Section 6. See also [Section 3.4 of the paper](https://arxiv.org/pdf/1806.03377#page=8).

### What changes with Adam?

Things get even more interesting if we bring in [Adam](https://www.haibinlaiblog.top/posts/paper-reading-iclr15-adam-a-method-for-stochastic-optimization-en/), which we looked at in an earlier post.

Each GPU keeps its current weights $W$, first moment $m$, and second moment $v$. To see what happens on a stage with a delay of $\tau$ steps, let’s go back to the simplified model with a uniform delay. Here I’ll count updates starting at 1, so the weights just before update $t$ are $\theta_{t-1}$.

$$
\begin{aligned}
g_t&=\nabla L_t(\theta_{t-1-\tau}),\\
m_t&=\beta_1 m_{t-1}+(1-\beta_1)g_t,\\
v_t&=\beta_2 v_{t-1}+(1-\beta_2)g_t^2.
\end{aligned}
$$

$$
\hat m_t=\frac{m_t}{1-\beta_1^t},
\qquad
\hat v_t=\frac{v_t}{1-\beta_2^t}
$$

$$
\boxed{\theta_t=\theta_{t-1}
-\eta\frac{\hat m_t}{\sqrt{\hat v_t}+\epsilon}}
$$

**We use the stashed weights to compute the gradient and the latest optimizer state to apply it.**

```python
def backward(batch_id, grad_output):
    old_weights = weight_stash[batch_id]
    activation = activation_stash[batch_id]

    # Compute gradients using the weights from the forward pass.
    grad_weights, grad_input = compute_backward(
        old_weights, activation, grad_output
    )
    send_to_previous_stage(grad_input)

    # Apply the update using the latest weights and optimizer state.
    optimizer.step(current_weights, grad_weights)
    release(batch_id)
```

With this implementation, the stash usually needs to hold only the extra weight versions. We can keep a single set of Adam’s first and second moments on each stage and update it as gradients arrive.

### A question I’m still thinking about

Recall the expression for momentum we looked at earlier.

$$
m_t=(1-\beta)\sum_{i=1}^{t}\beta^{t-i}g_i
$$

Momentum already draws on earlier gradients. If the pipeline also delays each gradient, we get

$$
\boxed{
m_t=(1-\beta)\sum_{i=1}^{t}
\beta^{t-i}\nabla L_i(\theta_{i-1-\tau})
}
$$

There are now two reasons why the update depends on the past.

- **The algorithm** deliberately retains information from earlier gradients through momentum.
- **The system** delivers gradients that are already stale when they arrive.

Both affect the dynamics of the optimizer. That leaves me with a question I’d love to investigate.

**When we change the pipeline depth, should we also retune the learning rate $\eta$, the momentum coefficient $\beta_1$, or even the second-moment decay rate $\beta_2$?**

That’s a very direct connection between the design of a distributed training system and the choice of optimizer settings.

<style>
  pd-lab { display: block; scroll-margin-top: 85px; }
  @media (max-width: 540px) {
    .prose h2[id^="8-pipedream"] ~ .article-table-scroll table { font-size: .85rem; table-layout: fixed; }
    .prose h2[id^="8-pipedream"] ~ .article-table-scroll table :is(th, td) { white-space: normal; overflow-wrap: anywhere; }
  }
  .prose .article-table-scroll { position: relative; }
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
