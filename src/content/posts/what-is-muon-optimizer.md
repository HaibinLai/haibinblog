---
title: "What Is Muon? From Vector to Matrix Optimizers, and a Family Tree"
description: "Muon's algorithm, the Newton-Schulz derivation, its optimizer family tree, and experiments on training and compression."
publishedAt: 2026-11-30T20:30:00Z
category: Research
tags: [Muon, Optimization, Deep Learning]
language: en
translationKey: muon-optimizer-overview
draft: false
cardImage: https://www.haibinlaiblog.top/images/muon-shi-shen-me/fig_update_spectra_en.png
cardImageFit: contain
---

> **In one sentence:** Muon orthogonalizes the momentum update for each matrix parameter (pushing all singular values toward 1). This corresponds to steepest descent under the spectral norm. Adam updates coordinates individually; Shampoo accumulates left and right matrix preconditioners. Muon can be viewed as "Shampoo without accumulation."
>
> This post covers the algorithm and its implementation, why it takes this form, how it relates to Adam, Shampoo, SOAP, and other optimizers, what the speedup numbers actually say, and where there may still be room for improvement. References are at the end.

---

## 1. Why a "matrix" optimizer?

Adam scales each parameter **individually**, dividing its gradient by its own historical scale. In effect, it treats a matrix $W\in\mathbb R^{m\times n}$ as $mn$ unrelated numbers.

Yet many of the largest parameter groups in a Transformer -- the attention Q/K/V/O projections and the MLP projections -- are **matrices** implementing linear maps $y=Wx$. They have rows, columns, singular values, and directions. A natural question is whether an optimizer can use that structure.

Here is the intuition. If the singular values of a gradient matrix decay rapidly, only a few directions are "speaking." An SGD update is dominated by those directions; the others barely move. Muon flattens the singular values so that the directions are treated more equally:

![Singular values of the update produced by different optimizers for the same 128 by 128 gradient matrix, whose singular values decay as i^{-1.2}; the updates have equal Frobenius norms. Original schematic based on synthetic data.](/images/muon-shi-shen-me/fig_update_spectra_en.png)

- **Blue:** SGD's update is the gradient itself, so the steep decay remains.
- **Orange:** SignSGD (Adam without momentum memory; see Section 4.3) takes signs coordinate by coordinate. The decay becomes shallower, but the trailing directions are still small.
- **Green:** Muon's update $UV^\top$ has every singular value equal to 1. The dashed line shows the practical five-step Newton-Schulz approximation, discussed in Section 3.

---

## 2. The algorithm

Muon (**M**omentum **O**rthogonalized by **N**ewton-Schulz) was introduced in a blog post by Keller Jordan and collaborators [[1]](#ref-1). It first computes SGD momentum as usual, orthogonalizes the update for each matrix, and then updates the parameters:

```text
B_t <- mu * B_{t-1} + G_t       # Momentum (the reference code uses a Nesterov form by default)
O_t <- NewtonSchulz5(B_t)       # Orthogonalization: push singular values toward 1
theta_t <- theta_{t-1} - eta * O_t
```

Some practical conventions:

- **Apply it only to hidden-layer 2D matrices.** Embeddings, output heads, LayerNorm gains and biases, and other non-matrix parameters still use AdamW.
- **Orthogonalize Q, K, and V separately.** The original blog reports better results this way.
- The reference implementation multiplies the result by the shape factor $\max(1,\text{rows}/\text{cols})^{1/2}$.
- In practice, orthogonalization uses **five Newton-Schulz steps** in bfloat16. That is the subject of the next section.

![Sample efficiency of different optimizers on the NanoGPT speedrun; the legend reports milliseconds per step: Adam 139, Shampoo 179/154, SOAP 301, and Muon 142. Source: Figure 1 of Keller Jordan's blog (linked image). This is the author's small-scale comparison; Section 5 discusses more systematic comparisons.](https://kellerjordan.github.io/images/muon/nanogpt_speedrun81w.png)

---

## 3. Newton-Schulz: obtaining the orthogonal factor without an SVD

### 3.1 The problem

We want $UV^\top$ when $G=U\Sigma V^\top$. A direct SVD is expensive and not particularly GPU-friendly. There is another expression:

$$UV^\top = G\,(G^\top G)^{-1/2}.$$

(Substitute $G=U\Sigma V^\top$ to check it.) The question becomes: how can we compute $(G^\top G)^{-1/2}$ using **matrix multiplications alone**?

### 3.2 The classical cubic iteration

First divide $G$ by its Frobenius norm so that all singular values lie in $[0,1]$. Let the normalized matrix be $X$; the eigenvalues of $X^\top X$ also lie in $[0,1]$. A first-order expansion of $t^{-1/2}$ around $t=1$ gives

$$(X^\top X)^{-1/2}\approx \tfrac32 I-\tfrac12X^\top X ,$$

and hence the iteration

$$X\leftarrow \tfrac32X-\tfrac12\,XX^\top X .$$

This is the classical Newton-Schulz iteration (also given in the appendix of Bernstein and Newhouse [[2]](#ref-2)). The key observation is that **it acts only on singular values**. If $X=U\Sigma V^\top$, then $XX^\top X=U\Sigma^3V^\top$. One step therefore maps each singular value $\sigma$ to

$$\sigma\ \mapsto\ \tfrac32\sigma-\tfrac12\sigma^3,$$

without changing the singular vectors. The scalar map has a fixed point at 1 and converges to it for $\sigma\in(0,\sqrt3)$. Repeated iterations push the singular values toward 1, producing $UV^\top$.

The entire procedure uses matrix multiplications, with no SVD or explicit inverse. That is why it fits the GPU so well.

### 3.3 The problem: small singular values move slowly

Near $\sigma=0$, the cubic map has slope only 1.5: a very small singular value grows by at most a factor of 1.5 per step. Going from $10^{-3}$ to above 0.5 takes **16 steps**. Gradient matrices do contain many small singular values.

### 3.4 Muon's solution: a quintic polynomial with a larger slope

Muon replaces the scalar map with a fifth-degree polynomial:

$$\phi(x)=ax+bx^3+cx^5,\qquad (a,b,c)=(3.4445,\,-4.7750,\,2.0315).$$

Its matrix form is the code from the original blog: `A = X @ X.T; B = b*A + c*A@A; X = a*X + B@X`. Each step applies $\phi$ to the singular values.

The design idea, as described in that blog:

- $\phi'(0)=a$, so a larger $a$ makes small singular values grow faster.
- The price is that the iteration no longer converges exactly to 1. The blog reports that training is unaffected if the resulting values stay within $[1-\varepsilon,1+\varepsilon]$, with $\varepsilon$ around 0.3. It therefore aims to maximize $a$ subject to a band around $[0.7,1.3]$.
- The coefficients were found using a "temporary gradient-based method," not a closed-form derivation.

The following figure compares three coefficient choices after the same five steps (my own numerical calculation):

![Singular values after five iterations: the classical cubic, a baseline quintic with coefficients (2, -1.5, 0.5), and Muon's tuned coefficients. The gray-green band spans 0.7 to 1.15. Original figure.](/images/muon-shi-shen-me/fig_ns_compare_en.png)

Some numbers for input $s=\sigma/\|G\|_F$ after five steps:

| $s$ | Classical cubic | Baseline quintic | **Muon coefficients** |
|---|---|---|---|
| $10^{-3}$ | 0.008 | 0.032 | **0.47** |
| $10^{-2}$ | 0.076 | 0.31 | **0.70** |
| $10^{-1}$ | 0.66 | 1.00 | 0.71 |
| $0.5$ | 1.00 | 1.00 | 0.77 |

The classical cubic is "accurate but slow"; Muon's coefficients are "fast but inexact." Most singular values enter a range around $0.7$ to $1.15$ and oscillate, while even tiny ones grow by hundreds of times. None is exactly 1. The reference code's docstring is more direct: the result is $US'V^\top$, where $S'_{ii}$ is roughly distributed as $\mathrm{Uniform}(0.5,1.5)$, and empirically this makes no difference to model performance relative to $UV^\top$.

### 3.5 Implementation details and cost

- **Initialization:** Divide by the Frobenius norm. Since $\mathrm{Ortho}(cG)=\mathrm{Ortho}(G)$, this does not change the ideal result.
- **Orientation:** Iterate in the "wide" orientation (`if rows > cols: X = X.T`), making $XX^\top$ the smaller Gram matrix.
- **Number of steps:** Use five. Moonlight tried ten, which was more accurate but not better in its experiments.
- **Overhead:** The blog estimates at most $Tm/B$ extra FLOPs ($T$ steps, model width $m$, and $B$ tokens per batch), below 1% in typical training. In Moonlight's distributed implementation, measured optimizer latency was about 1% to 3% of forward-plus-backward time.
- **Can it be cheaper?** Dion3 (Amsel et al., 2026) targets exactly this cost [[3]](#ref-3). Standard Newton-Schulz multiplies the large $n\times m$ matrix at every step. *Gram Newton-Schulz* first forms the smaller $n\times n$ matrix $XX^\top$, iterates entirely there, and multiplies the large matrix only twice at the end. It is mathematically equivalent to the standard iteration, but a naive half-precision implementation has numerical problems (one Llama-430M experiment in the paper produced only Inf values), so the method restarts partway through. Together with symmetry-aware GPU kernels, the paper reports a 1.5-2x speedup for Newton-Schulz on one GPU.

---

## 4. Muon's mathematical properties

### 4.1 The update is the closest semi-orthogonal matrix

$$\mathrm{Ortho}(G)=\arg\min_{O:\;O^\top O=I\text{ or }OO^\top=I}\|O-G\|_F = UV^\top .$$

Bernstein and Newhouse prove this and note that the minimizer is unique when $G$ has full rank [[2]](#ref-2). Thus **every singular value of the ideal Muon update is 1**: that is the green line in Section 1.

### 4.2 Steepest descent under the spectral norm

This moves Muon from "an effective trick" toward a principled method. In a local quadratic model, steepest descent chooses a step by

$$\arg\min_{\Delta w}\Big[g^\top\Delta w+\tfrac{\lambda}{2}\|\Delta w\|^2\Big]=-\frac{\|g\|^\dagger}{\lambda}\,\arg\max_{\|t\|=1}g^\top t ,$$

where $\|\cdot\|^\dagger$ is the dual norm. For matrices with the **spectral norm**, we solve $\max_{\|T\|_2\le1}\langle G,T\rangle$. The calculation takes two steps:

$$\langle G,T\rangle=\sum_i\sigma_i\,u_i^\top T v_i\ \le\ \sum_i\sigma_i\,\|T\|_2\ \le\ \sum_i\sigma_i=\mathrm{tr}\,\Sigma ,$$

with equality at $T=UV^\top$. So $UV^\top$ is the direction of greatest gradient alignment in the spectral-norm ball, whose dual norm is the sum of singular values (the nuclear norm).

![Steepest descent under different norms: changing the norm changes the direction. Source: Bernstein and Newhouse, "Old Optimizer, New Norm," arXiv:2409.20325, Figure 1 (linked image).](https://arxiv.org/html/2409.20325v2/norms.svg)

Two qualifications matter. The true steepest-descent step also contains a factor of $\sum\sigma_i$, which Muon's implementation **drops** (as Pethick et al. note [[4]](#ref-4)). Strictly speaking, Muon uses a linear minimization oracle on the spectral-norm ball. Moreover, this characterization assumes exact orthogonalization, whereas Section 3.4 shows that the practical iteration is inexact. Moonlight [[5]](#ref-5) likewise says the norm constraint is the spectral norm *when the formula is computed exactly*.

### 4.3 Adam and SignSGD: change the norm

In the same framework, a different norm yields a different algorithm. For a vector with the $\ell_\infty$ norm, $\arg\max_{\|t\|_\infty\le1}g^\top t=\mathrm{sign}(g)$: **SignSGD**. Bernstein and Newhouse show that, with Adam's two moving averages disabled, its update is $g/\sqrt{g^2}=\mathrm{sign}(g)$. Hence:

- Adam is "coordinate-wise" steepest descent, associated with an $\ell_\infty$-type norm.
- Muon is "matrix-level" steepest descent under the spectral norm.

Table 1 of Pethick et al. lists them side by side: SignSGD is an LMO on a max-norm ball; Muon is an LMO on a spectral-norm ball.

### 4.4 Shampoo without accumulation

Shampoo maintains left and right preconditioners for matrix gradients:

$$L_t=L_{t-1}+G_tG_t^\top,\quad R_t=R_{t-1}+G_t^\top G_t,\qquad W_{t+1}=W_t-\eta\,L_t^{-1/4}G_tR_t^{-1/4}.$$

If we **do not accumulate** and use only the current step, substituting $G=USV^\top$ gives

$$(GG^\top)^{-1/4}\,G\,(G^\top G)^{-1/4}=(US^{-1/2}U^\top)(USV^\top)(VS^{-1/2}V^\top)=UV^\top .$$

This is Muon's update. Bernstein and Newhouse make this observation [[2]](#ref-2), and Keller's blog gives the same derivation [[1]](#ref-1). Add momentum before orthogonalization and we obtain Muon, although Shampoo [[6]](#ref-6) needs inverse fourth roots, which are more expensive than Newton-Schulz. (For a rectangular matrix, either $GG^\top$ or $G^\top G$ is singular; read the identity using a reduced SVD or pseudoinverses.)

### 4.5 Update RMS and transferring the learning rate

The Frobenius norm of $UV^\top$ is $\sqrt{\min(m,n)}$. Thus, for a full-rank $m\times n$ matrix, the update's **root mean square (RMS)** is $\sqrt{1/\max(m,n)}$ (Moonlight, Lemma 1). At a fixed learning rate, matrices of different shapes receive updates of different magnitudes.

Moonlight made two important changes to use Muon at scale:

1. **Add weight decay:** $W_t=W_{t-1}-\eta_t(O_t+\lambda W_{t-1})$. Without it, the RMS of weights and layer outputs grows during long large-model training, eventually exceeding what bf16 can represent accurately; Muon's advantage disappears.
2. **Match AdamW's update RMS:** AdamW's update RMS is empirically around 0.2-0.4. Multiplying Muon's update by $0.2\sqrt{\max(A,B)}$ sets its RMS to 0.2. One can then **reuse learning rates and weight decay tuned for AdamW**.

They also ablate the second choice (800M model, Table 1): exactly matching the update norm and simply using $0.2\sqrt{\max(A,B)}$ both yield validation loss 2.789, versus 2.812 for the baseline. The cheaper option is therefore sufficient there.

### 4.6 Why does Muon win: lifting small directions or suppressing large ones?

Section 3.3 left an open question. Orthogonalization does two things at once: it amplifies small singular values and flattens large ones. Which part produces the gain?

Goyal and Ramkumar's *Spectrally Targeted Muon* (2026) separates the two [[7]](#ref-7). For a threshold $\tau$, it orthogonalizes only singular directions above (or below) $\tau$, leaving the others unchanged. At the extremes, it recovers Muon and normalized SGD. In implementation, it runs Newton-Schulz on a shifted Gram matrix $M^\top M-\tau^2I$ to obtain a projection, avoiding an SVD.

They train a 12-layer, 768-wide NanoGPT on 0.80B tokens and report final validation losses:

| Method | Validation loss |
|---|---|
| Muon | 3.280 |
| Orthogonalize only directions **above** $\tau$ ($\tau$ from $10^{-4}$ to $3\times10^{-3}$) | 3.425 -> 3.875 |
| Orthogonalize only directions **below** $\tau$ (same range) | 3.772 -> 3.309 |
| AdamW / AdamW with warmup | 3.468 / 3.396 |

The interpretation is direct. Processing only large directions never catches up: even the best value, 3.425, is worse than AdamW with warmup. Processing only small directions, at $\tau=3\times10^{-3}$, comes within 0.03 of Muon while touching at most 13% of the momentum's squared norm. **Much of Muon's benefit therefore appears to come from lifting small directions that the gradient would otherwise neglect**, and it may not need to lift all of them. Conversely, suppressing large singular values keeps the weight spectrum flat but contributes little to the loss improvement. This anticipates Section 8: a flatter spectrum and a better model are not the same thing.

There is another interesting detail: warmup helps AdamW (3.468 -> 3.396) but hurts Muon (3.280 -> 3.309). The authors suggest that AdamW needs many low-rank coordinate-wise steps to build structure gradually, whereas Muon can write a full-rank matrix in one step; warmup merely delays those full-speed steps.

This is a v1 preprint with NanoGPT results only, and some settings have just one or two seeds. It is a useful clue, not a settled conclusion.

---

## 5. How much faster is Muon?

![Moonlight's scaling-law experiment comparing Muon (blue) and AdamW (red), with five model sizes for each. Source: Liu et al., arXiv:2502.16982, Figure 1(a), CC BY-NC-ND 4.0 (linked image).](https://arxiv.org/html/2502.16982v1/chinlaw_8k_flops_ratio.svg)

Two studies give different numbers [[5]](#ref-5), [[8]](#ref-8):

| Source | Finding | Conditions |
|---|---|---|
| **Moonlight** [[5]](#ref-5) | About 2x compute efficiency (about 52% of the training FLOPs for the same performance) | Scaling-law fit for dense Llama-style models with 399M-1.5B parameters, in a compute-optimal (about 1x Chinchilla) setting |
| **Wen et al.** [[8]](#ref-8) | Against a tuned AdamW, Muon/SOAP achieve about 1.3-1.4x at 0.1B but only about 1.1x at 1.2B | Ten optimizers, four scales, and 1-8x Chinchilla; they argue that many reported 2x speedups use weak baselines |

Moonlight's downstream numbers also deserve attention (its Table 4, around 1.2T tokens, AdamW Moonlight-A versus Muon under matched settings). MMLU is nearly tied, 60.2 versus 60.4. Muon does better on HumanEval, 37.2 versus 29.3, and MATH, 19.8 versus 16.1. AdamW does better on BBH, 45.3 versus 43.2. So the "2x" refers to the loss curve; downstream tasks do not line up quite so neatly.

Wen et al. also find that Muon is strongest at data ratios of 1-4x Chinchilla, while Kron and SOAP overtake it beyond 8x. Extrapolating their fitted scaling laws to 7B at 1x Chinchilla suggests slightly higher loss for Muon than AdamW. That is **an extrapolation, not an observation**.

![Wen et al.: relative speedup over AdamW decreases with model size at 8x Chinchilla data. Source: Wen et al., arXiv:2509.02046, bottom-left panel of Figure 1, CC BY 4.0.](https://arxiv.org/html/2509.02046v3/speedup_vs_model_size.svg)

The short version: **Muon's advantage is larger for small models, shrinks for larger models and longer training, and depends on how well the baseline was tuned.**

---

## 6. The optimizer family tree: how each paper relates to Muon

![Optimizer family tree (original figure). Solid lines show historical development; dashed lines show mathematical connections.](/images/muon-shi-shen-me/fig_family_en.png)

† means that the description here is based only on the paper's abstract.

### Precursors and relatives

| Paper | In one sentence | Relationship to Muon |
|---|---|---|
| **Adam** [[9]](#ref-9) / **AdamW** [[10]](#ref-10)† | Adaptive moment estimation; decoupled weight decay | Coordinate-wise; removing the moving averages gives SignSGD (Section 4.3). Muon still uses AdamW for non-matrix parameters |
| **Shampoo** [[6]](#ref-6) | One preconditioner per tensor dimension | Shampoo without accumulation equals Muon (Section 4.4) |
| **SOAP** [[11]](#ref-11) | Run Adam in Shampoo's eigenbasis | Also matrix-preconditioned; the original paper does not discuss Muon. Note that SOAP uses a 1/2 power, not the 1/4 power that reduces to $UV^\top$ |
| **Old Optimizer, New Norm** [[2]](#ref-2) | Unify Adam and Shampoo as steepest descent under different norms | The **theoretical foundation** (Sections 4.2 and 4.4) |
| **Scion / norm-constrained LMOs** [[4]](#ref-4) | Optimize using linear minimization over norm balls | Muon is an LMO on the spectral-norm ball; Scion extends norm constraints to all layers |
| **Spectral-norm constraint analysis of Muon** [[12]](#ref-12)† | Place Muon in a Lion-$\mathcal K$ framework | Discusses implicit constraints on the weight spectral norm with decoupled weight decay |
| **Implicit bias** [[13]](#ref-13)† | Spectral descent and Muon converge to spectral-norm max-margin solutions in multiclass linear classification | A theoretical bias result for Muon in a simplified setting |

### Taking it apart: which part of Muon matters?

| Paper | In one sentence | Relationship to Muon |
|---|---|---|
| **Whitening versus variance adaptation** [[14]](#ref-14)† | Matrix-whitening optimizers outperform Adam, but variance adaptation explains much of the gain | A reminder that not all of Muon's benefit need come from orthogonalization itself |
| **Spectrally Targeted Muon** [[7]](#ref-7) | Orthogonalize singular directions only above or below $\tau$; varying $\tau$ interpolates between Muon and normalized SGD | Section 4.6: the gain comes mainly from lifting small directions; suppressing large ones mostly flattens the spectrum |

### Scaling up

| Paper | In one sentence | Relationship to Muon |
|---|---|---|
| **Moonlight** [[5]](#ref-5) | Weight decay and update-RMS matching; 3B/16B MoE; 5.7T tokens | Section 4.5, Section 5, and distributed training in Section 9. Also reports higher SVD entropy for Muon in over 90% of matrices |
| **Dion3** [[3]](#ref-3) | Make Muon cheaper with Gram Newton-Schulz, symmetric GPU kernels, and batched communication for same-shaped matrices; orthogonalize only a fraction $f$ of momentum rows per step | Retains Muon's update when $f=1$. Reports up to 6x faster optimizer steps with matched or slightly better loss. See Sections 3.5 and 9 |
| **Fantastic Pretraining Optimizers** [[8]](#ref-8) | Carefully tuned comparison of ten optimizers | Section 5: speedup declines toward 1.1x as models grow |
| **Newton-Muon** [[15]](#ref-15) | Interpret Muon as a Newton-like method that omits the input second moment | Writes the update as $\mathrm{msgn}(G(ZZ^\top)^{-1})$; returns to Muon when $ZZ^\top\propto I$ |
| **Muon fine-tuning mismatch** [[16]](#ref-16)† | Fine-tuning an Adam-pretrained model with Muon can hurt performance | Pretraining and fine-tuning optimizers may need to match |

### What do the weights look like, and can we compress them?

| Paper | In one sentence | Relationship to Muon |
|---|---|---|
| **Beneventano et al.** [[17]](#ref-17)† | Polar-decomposition updates produce flat singular-value spectra | A theoretical discussion of the same phenomenon |
| **HTMuon** [[18]](#ref-18)† | Raise momentum singular values to a power $p\in(0,1)$ to obtain a heavier-tailed spectrum | Treats Muon's suppression of heavy tails as something to correct |
| **Singh** [[19]](#ref-19)† | Adam's coordinate-dependent updates cannot recover low-rank solutions found by GD, whereas spectral-norm methods can | Discusses Muon through its inductive bias |
| **NuMuon** [[20]](#ref-20) | Constrain the update's nuclear norm, implemented by retaining only the top $k$ singular directions | Produces more compressible weights, at a cost of 5%-14% worse uncompressed perplexity than Muon (still better than AdamW). Numbers in Section 8 |
| **Spectral Weight Decay** [[21]](#ref-21) | Apply nuclear-norm shrinkage to weights using the same five-step Newton-Schulz iteration as Muon | Primarily designed for Adam-type optimizers; validation loss rises "sharply" in its Muon sweep |
| **OSP** [[22]](#ref-22)† | Muon + single-scale RMSNorm + embedding projection improves four-bit quantization of a 1.4B model | Uses Muon to train a more quantizable model |
| **Vlassis et al.** [[23]](#ref-23)† / **He et al.** [[24]](#ref-24)† / **Catalan-Tatjer et al.** [[25]](#ref-25)† | Optimizers, outlier features, and quantization | Outlier metrics do not predict quantization degradation across optimizers; non-diagonal preconditioning (SOAP) reduces outliers |
| **BMuon** [[26]](#ref-26)† | Muon-trained Transformers lose more accuracy under MLP channel pruning | Muon's structure can be unfriendly to pruning |

---

## 7. Further reading in Chinese

For an introduction in Chinese, see Su Jianlin's explanations of Muon's principles [[27]](#ref-27), Moonlight's practice [[28]](#ref-28), and a practical Muon guide [[29]](#ref-29).

---

## 8. Our experiment: are Muon-trained weights easy to compress?

These are results from our project asking whether Muon-trained weights are flat or low-rank.

**Flatness and low rank are not contradictory.** Moonlight [[5]](#ref-5) measures SVD entropy; NuMuon [[20]](#ref-20) uses normalized stable rank and describes Muon models as "low-rank." We computed both metrics on 17 pairs of public AdamW/Muon checkpoints, ranging from 130M to 1.2B parameters:

![Across 17 matched checkpoint pairs: Muon minus AdamW in entropy H (left) and stable rank sr (middle), and the fraction of matrices with higher entropy under Muon (right). Our experiment.](/images/muon-shi-shen-me/fig_flatness_17pairs.png)

Muon scores **higher on both metrics for all 17 pairs**, with the gap narrowing as the amount of training data grows. Both optimizers' stable ranks remain well below 1 (0.08-0.18, versus 0.34 for a random matrix); Muon's are simply higher.

![Weight spectra for our own 49M-parameter models trained on 0.21B tokens: AdamW, Muon, and Muon with nuclear-norm decay; median across 42 matrices. Our experiment.](/images/muon-shi-shen-me/fig_spectra_ours_en.png)

**Spectral flatness does not determine compressibility.** For a naive truncated SVD, output error is **exactly** the product of the discarded tail energy and an *alignment factor* measuring input variance along those discarded directions:

$$\frac{\mathbb E\|E_kx\|^2}{\mathbb E\|Wx\|^2}=\tau_k\times A_k .$$

Entropy and stable rank see only $\tau_k$. Muon's updates are isotropic (Section 4.1), and the singular values of its weights are almost unrelated to input variance: we measure correlations from $-0.04$ to $-0.14$, versus $0.45$ to $0.74$ for AdamW. Consequently, Muon incurs 1.5-10x more loss than AdamW under naive SVD truncation; diagonal scaling (ASVD) does even worse, while full whitening (SVD-LLM) narrows the gap to 1.1-1.55x.

**Can we train a more compressible Muon model?** We tested NuMuon-style update truncation and nuclear-norm decay (the same broad idea as Spectral Weight Decay). Both have precedents; ours is a controlled comparison, not a new method. The outcome is a tradeoff curve:

![At 0.63B tokens with a 49M model, increasing nuclear-norm decay strength lambda trades uncompressed validation loss against loss after SVD-LLM compression to 70%; nu50 retains the top 50% of singular directions in the update. Our experiment, mean of three seeds, except two seeds for lambda=0.1.](/images/muon-shi-shen-me/fig_tradeoff_en.png)

Larger $\lambda$ improves compressed performance but worsens uncompressed validation loss. No point wins on both axes. At 0.21B tokens, $\lambda=0.3$ gives lower validation loss than Muon; at 0.63B it is higher by 0.076. So "no validation cost" holds only with less data. Also, if the compressor always keeps the top $k$ singular directions, penalizing only the discarded spectral tail has **no effect at all** on the compressed weights. A smaller tail alone cannot explain a better compressed loss.

NuMuon's own numbers have the same shape (Llama3-1.8B at 40% compression; lower perplexity is better) [[20]](#ref-20):

| | Muon | NuMuon |
|---|---|---|
| Uncompressed | 15.39 | 17.56 |
| After ASVD | 1443.6 | 20.6 |
| After SVD-LLM | 26.4 | 19.2 |
| After Dobi-SVD | 20.4 | 18.6 |

Two things stand out. First, the Muon model collapses to 1443.6 under ASVD, consistent with our finding that diagonal scaling is particularly poor for Muon. Second, NuMuon is not free: uncompressed perplexity worsens, and each training step becomes about 18% slower (25.4 versus 30.0 seconds) because it needs a top-$k$ SVD. The gains and costs tell the same story as the tradeoff curve above.

**Scope:** Our experiments cover only one 49M architecture and the C4 dataset.

---

## 9. Possible directions for improvement

1. **Better Newton-Schulz:** The coefficients were tuned provisionally, and five steps still do not push the tiniest singular values to 1. Dion3's Gram iteration attacks cost instead; the two approaches could be combined [[3]](#ref-3).
2. **Include input covariance:** Newton-Muon writes the update as $\mathrm{msgn}(G(ZZ^\top)^{-1})$ and reports 6% fewer steps and around 4% less wall time in an early Modded-NanoGPT setup. This was a small, single reproduction and needs more validation [[15]](#ref-15).
3. **A more compressible Muon:** NuMuon truncates updates [[20]](#ref-20); Spectral Weight Decay shrinks the nuclear norm [[21]](#ref-21). The Section 8 tradeoff means compression gains and validation costs must be reported together.
4. **Scaling and hyperparameter transfer:** Moonlight's $0.2\sqrt{\max(A,B)}$ rule [[5]](#ref-5).
5. **Stability:** QK-Clip / MuonClip addresses MaxLogit spikes after amplification [[30]](#ref-30).
6. **Update only part of the matrix:** Three papers ask, for different reasons, whether each step must orthogonalize the entire momentum. Spectrally Targeted Muon is a probe for which directions matter [[7]](#ref-7). NuMuon retains the top $k$ singular directions for compressibility [[20]](#ref-20). Dion3 selects a fraction $f$ of rows (recommending $f=1/4$ or $1/8$) to save compute; it reports slightly lower loss than NorMuon on a 1B model trained for 100B tokens [[3]](#ref-3). Together they suggest that some part of Muon's update may be redundant, but they disagree on *which* part.
7. **Distributed implementation:** Muon needs one momentum buffer; AdamW needs two. When matrices are sharded across devices, gradients must first be gathered. Moonlight's main text puts communication volume at 1-1.25x distributed AdamW, but a footnote says measurements are closer to 1.44x. Those numbers do not line up, so measure your own workload [[5]](#ref-5). Dion3 batches same-shaped matrices into a single all-to-all, reducing communication rounds from $O(N/\text{world size})$ to $O(1)$ [[3]](#ref-3).
8. **Match pretraining and fine-tuning:** Switching optimizers can cost performance (Moonlight's SFT experiment [[5]](#ref-5); Qu et al. [[16]](#ref-16)).
9. **The advantage shrinks at scale:** Wen et al.'s result [[8]](#ref-8) raises the question of whether this is an intrinsic limit of Muon or a baseline-tuning effect.

---

## 10. Summary and reading order

1. Muon takes a momentum update, orthogonalizes it (pushing singular values toward 1), and applies it. The practical implementation uses five Newton-Schulz steps and targets hidden-layer matrices.
2. Newton-Schulz uses matrix multiplications to push singular values toward 1. Muon's quintic polynomial has a larger slope at zero, quickly amplifying small singular values; the price is a result around $0.7$-$1.15$, not exactly 1.
3. Mathematically, the ideal direction is steepest descent under the spectral norm, and it is also Shampoo without accumulation. The difference from Adam is, in part, **which norm** the optimizer uses.
4. When the effects are separated, the gain appears to come mostly from lifting neglected small singular directions. Flattening large ones mainly flattens the spectrum (Section 4.6).
5. Scaling up requires weight decay and update-RMS matching. The speedup is larger for small models and falls toward about 1.1x for larger models with stronger baselines.
6. Muon-trained weights have flatter spectra than AdamW-trained weights. Compression methods must account for the optimizer; spectrum shape alone is not enough.

Suggested reading order: [[1]](#ref-1) -> Sections 1-3 of [[2]](#ref-2) -> Sections 2-3 of [[5]](#ref-5) -> Sections 1 and 3 of [[8]](#ref-8) (for a reality check). For Chinese introductions, see [[27]](#ref-27)-[[29]](#ref-29).

---

## References

1. <span id="ref-1"></span>Jordan, K. (2024). [*Muon: An optimizer for hidden layers in neural networks*](https://kellerjordan.github.io/posts/muon/). Blog post.
2. <span id="ref-2"></span>Bernstein, J., & Newhouse, L. (2024). [*Old Optimizer, New Norm: An Anthology*](https://arxiv.org/abs/2409.20325). arXiv:2409.20325.
3. <span id="ref-3"></span>Amsel, N., et al. (2026). [*Dion3: Full-Stack Orthogonal Updates*](https://arxiv.org/abs/2608.11612). arXiv:2608.11612.
4. <span id="ref-4"></span>Pethick, T., et al. (2025). [*Training Deep Learning Models with Norm-Constrained LMOs*](https://arxiv.org/abs/2502.07529). arXiv:2502.07529.
5. <span id="ref-5"></span>Liu, J., et al. (2025). [*Muon is Scalable for LLM Training*](https://arxiv.org/abs/2502.16982). arXiv:2502.16982.
6. <span id="ref-6"></span>Gupta, V., et al. (2018). [*Shampoo: Preconditioned Stochastic Tensor Optimization*](https://arxiv.org/abs/1802.09568). arXiv:1802.09568.
7. <span id="ref-7"></span>Goyal, V., & Ramkumar, R. (2026). [*Spectrally Targeted Muon*](https://arxiv.org/abs/2610.10965). arXiv:2610.10965.
8. <span id="ref-8"></span>Wen, K., et al. (2025). [*Fantastic Pretraining Optimizers and Where to Find Them*](https://arxiv.org/abs/2509.02046). arXiv:2509.02046.
9. <span id="ref-9"></span>Kingma, D. P., & Ba, J. (2014). [*Adam: A Method for Stochastic Optimization*](https://arxiv.org/abs/1412.6980). arXiv:1412.6980; ICLR 2015.
10. <span id="ref-10"></span>Loshchilov, I., & Hutter, F. (2017). [*Decoupled Weight Decay Regularization*](https://arxiv.org/abs/1711.05101). arXiv:1711.05101; ICLR 2019.
11. <span id="ref-11"></span>Vyas, N., et al. (2024). [*SOAP: Improving and Stabilizing Shampoo using Adam*](https://arxiv.org/abs/2409.11321). arXiv:2409.11321.
12. <span id="ref-12"></span>Chen, L., et al. (2025). [*Muon Optimizes Under Spectral Norm Constraints*](https://arxiv.org/abs/2506.15054). arXiv:2506.15054.
13. <span id="ref-13"></span>Fan, C., et al. (2025). [*Implicit Bias of Spectral Descent and Muon on Multiclass Separable Data*](https://arxiv.org/abs/2502.04664). arXiv:2502.04664.
14. <span id="ref-14"></span>Frans, K., et al. (2025). [*What Really Matters in Matrix-Whitening Optimizers?*](https://arxiv.org/abs/2510.25000). arXiv:2510.25000.
15. <span id="ref-15"></span>Du, Z., & Su, W. (2026). [*The Newton-Muon Optimizer*](https://arxiv.org/abs/2604.01472). arXiv:2604.01472.
16. <span id="ref-16"></span>Qu, X., et al. (2026). [*Can Muon Fine-tune Adam-Pretrained Models?*](https://arxiv.org/abs/2605.10468). arXiv:2605.10468.
17. <span id="ref-17"></span>Beneventano, P., et al. (2026). [*The Spectral Dynamics and Noise Geometry of Muon*](https://arxiv.org/abs/2606.08388). arXiv:2606.08388.
18. <span id="ref-18"></span>Pang, T., et al. (2026). [*HTMuon: Improving Muon via Heavy-Tailed Spectral Correction*](https://arxiv.org/abs/2603.10067). arXiv:2603.10067.
19. <span id="ref-19"></span>Singh, D. (2026). [*The Loss Does Not See the Basis, but Adam Does*](https://arxiv.org/abs/2608.05136). arXiv:2608.05136.
20. <span id="ref-20"></span>Dolatabadi, H. M., et al. (2026). [*NuMuon: Nuclear-Norm-Constrained Muon for Compressible LLM Training*](https://arxiv.org/abs/2603.03597). arXiv:2603.03597.
21. <span id="ref-21"></span>Andriianov, D., et al. (2026). [*Spectral Weight Decay: Inducing Low-Rank Structure in Neural Network Weights*](https://arxiv.org/abs/2610.11730). arXiv:2610.11730.
22. <span id="ref-22"></span>Park, J., et al. (2025). [*Outlier-Safe Pre-Training for Robust 4-Bit Quantization of Large Language Models*](https://arxiv.org/abs/2506.19697). arXiv:2506.19697.
23. <span id="ref-23"></span>Vlassis, G., et al. (2025). [*Beyond Outliers: A Study of Optimizers Under Quantization*](https://arxiv.org/abs/2509.23500). arXiv:2509.23500.
24. <span id="ref-24"></span>He, B., et al. (2024). [*Understanding and Minimising Outlier Features in Transformer Training*](https://proceedings.neurips.cc/paper_files/paper/2024/hash/986292a930c3692168b177a770025ab3-Abstract-Conference.html). NeurIPS 2024.
25. <span id="ref-25"></span>Catalan-Tatjer, A., et al. (2025). [*Training Dynamics Impact Post-Training Quantization Robustness*](https://arxiv.org/abs/2510.06213). arXiv:2510.06213.
26. <span id="ref-26"></span>Assalouh, R., et al. (2026). [*BMuon: Budgeting Muon's Spectral Geometry for Structured Compressibility*](https://arxiv.org/abs/2610.23571). arXiv:2610.23571.
27. <span id="ref-27"></span>Su Jianlin. (2024). [《Muon优化器赏析：从向量到矩阵的本质跨越》](https://kexue.fm/archives/10592) [*Muon Optimizer: From Vectors to Matrices*] (in Chinese). 科学空间.
28. <span id="ref-28"></span>Su Jianlin. (2025). [《Muon续集：为什么我们选择尝试Muon？》](https://kexue.fm/archives/10739) [*Muon, Continued: Why Did We Try Muon?*] (in Chinese). 科学空间.
29. <span id="ref-29"></span>Su Jianlin. (2025). [《Muon优化器指南：快速上手与关键细节》](https://kexue.fm/archives/11416) [*A Practical Guide to the Muon Optimizer*] (in Chinese). 科学空间.
30. <span id="ref-30"></span>Su Jianlin. (2025). [《QK-Clip：让Muon在Scaleup之路上更进一步》](https://kexue.fm/archives/11126) [*QK-Clip: Taking Muon Further in Scale-up*] (in Chinese). 科学空间.
