---
title: 火星文会被大模型的训练数据清洗掉吗？
slug: martian-chinese-llm-pretraining
description: 同一句火星文，单独发在论坛里可能被删，引用在长文里却可能留下。结合 26 项公开资料，看看中文预训练语料如何筛选，以及怎样测量筛选对模型理解的影响。
publishedAt: 2026-12-15
category: Research
tags: [LLM, NLP, 预训练, 数据清洗]
language: zh-CN
draft: false
cardImage: "https://raw.githubusercontent.com/HaibinLai/image-backend/main/2026-12/martian-chinese-llm-pretraining.webp"
---

假设有人在论坛里回了一句“伱ぬ，狠高興認識伱”。十几年后，另一位网友写了一篇介绍火星文的长文，顺手引用了这句话。大模型更有可能读到哪一个版本？

**在某些公开的清洗规则下，原帖可能被删，长文里的引文却能留下。** 这两处文字一模一样，区别在于清洗程序把多大一段内容当成一份文档。

## 一条留言怎么消失了

中文语料项目 MNBVC 在项目说明里明确提到了火星文，收集范围也包括帖子和聊天记录。沿着这条线索，我们能确认有人有意收集这种写法。至于哪些样本后来进入了哪次训练，项目说明没有给出答案。[〔15〕](https://github.com/esbatmop/MNBVC/blob/main/README.md)

另一个独立项目 ChineseWebText 给出了具体的筛选规则。它面向简体中文网页，预处理时会去掉总长度不足 200 字符、平均行长不足 10 字符或汉字占比低于 30% 的文档。[〔13〕](https://arxiv.org/html/2311.01149v2)

把这套规则用在开头的例子上，结果就很有意思了。

| 清洗程序拿到的文档 | 只看长度这一条规则 |
| --- | --- |
| 单独一条“伱ぬ，狠高興認識伱” | 不足 200 字符，删除 |
| 单独一条“你好，很高兴认识你” | 同样删除 |
| 一篇 800 字的文章，中间引用了那句火星文 | 通过总长度检查，还要接受其他筛选 |

这是按论文规则做的推演。要是爬虫把整个讨论串存成一页，第一条留言也可能留下。**只统计消失了多少条火星文，很容易把短文本受到的影响算在写法头上。**

## 清洗时，谁来定义“质量”？

早期研究者关心的是怎么读懂这些字。Song 等人指出，读者会结合字形、读音和上下文理解中文网络新词。后来也有研究专门分析了火星文的构字规律。[〔1〕](https://arxiv.org/abs/1212.3228)[〔2〕](https://jcs.iie.ac.cn/xxaqxben/ch/reader/view_abstract.aspx?file_no=20220501)

一种常见做法是先把表达还原成标准写法。研究者试过按字形和读音寻找候选词，也试过让模型根据整句话来选。[〔3〕](https://aclanthology.org/P11-1038/)[〔5〕](https://clinjournal.org/clinj/article/view/74)[〔6〕](https://ojs.aaai.org/index.php/ICWSM/article/view/3234) 这对提取信息可能很有用。不过，如果问题是“这条留言为什么一看就像早年的 QQ 签名”，换回标准中文就把线索抹掉了。规范化研究也因此评估改写对具体任务的影响。[〔4〕](https://aclanthology.org/N15-1045/)[〔7〕](https://aclanthology.org/2021.wnut-1.55/)

到了大规模预训练，筛选程序还得决定整页文字值不值得保留。CCNet 用维基百科等参考语料衡量网页文本与它们的接近程度。ChineseWebText 2.0 则分别提供质量、领域和毒性信息。多语言语料项目还需要处理语言识别和不同语言的阈值选择。[〔8〕](https://aclanthology.org/2020.lrec-1.494/)[〔14〕](https://arxiv.org/abs/2411.19668)[〔11〕](https://arxiv.org/abs/2506.20920)[〔12〕](https://aclanthology.org/2024.lrec-main.377/)

这些选择确实会改变留下来的内容。研究者审计英文 C4 时发现，屏蔽词表更容易删掉来自或涉及某些少数群体的文本。另一项美国高中校报研究发现，来自较富裕、城市化程度较高地区的校报更容易得到高质量判定。多语言语料审计同时发现了不少语言误标和不可用文本。[〔16〕](https://aclanthology.org/2021.emnlp-main.98/)[〔17〕](https://aclanthology.org/2022.emnlp-main.165/)[〔18〕](https://aclanthology.org/2022.tacl-1.4/) 这些研究给出了检查清洗偏差的方法，中文火星文的实际删除率仍然未知。

## 怎样才能知道火星文值不值得留？

RefinedWeb、FineWeb 和其他受控预训练实验表明，筛选和去重可以提高一部分基准成绩。可即使模型做知识问答的分数上升了，我们仍然不知道它能否读懂那条留言。[〔9〕](https://arxiv.org/abs/2306.01116)[〔10〕](https://arxiv.org/abs/2406.17557)[〔19〕](https://aclanthology.org/2024.naacl-long.179/)[〔20〕](https://arxiv.org/abs/2406.11794)

反过来，模型能把“伱ぬ”读成“你好”，也不能证明它见过原帖。ByT5 和 RoCBert 的研究分别展示了字节表示、中文读音和字形信息如何帮助模型处理文字变体。评测时还得分辨模型究竟是没看懂，还是读懂后选择不回答。[〔21〕](https://aclanthology.org/2022.tacl-1.17/)[〔22〕](https://aclanthology.org/2022.acl-long.65/)[〔26〕](https://arxiv.org/abs/2610.09033)

如果要把这个问题做成实验，我会分两步。

1. **先测哪些文字被删了。** 把真实留言和人工核对过的标准中文配成对，保持来源和上下文一致，分别按单条留言和整页讨论串运行清洗流程。逐步记录哪些版本被删、触发了哪条规则，再抽查被删内容是否仍能读懂。[〔16〕](https://aclanthology.org/2021.emnlp-main.98/)[〔24〕](https://arxiv.org/abs/2309.02033)[〔25〕](https://arxiv.org/abs/2402.00159)
2. **再测留下它有什么用。** 固定模型和训练预算，比较删除、保留原文、只留规范版、原文与规范版配对四种方案。用未见过的表达测试语义理解、语气判断和标准中文能力，并排除训练集与测试集的重复。[〔20〕](https://arxiv.org/abs/2406.11794)[〔23〕](https://aclanthology.org/2022.acl-long.577/)

回到开头，如果最后只剩下那篇介绍火星文的文章，模型仍可能学会“伱ぬ”是什么意思。它少见到的，是当时谁会这样打招呼，对方又是怎么回的。**一句话被保存了，使用这句话的场景却可能消失了。**

*本文根据截至 2026 年 11 月 29 日查阅的公开资料整理。文中的例子和实验设计用于说明如何验证假设，尚未实际运行。*

## 参考文献

以下共 26 项来源。除第 15 项为项目说明外，其余为论文；年份按所链接的会议、期刊或预印本版本标注。

1. Song, P., et al. 2012. [Language Without Words: A Pointillist Model for Natural Language Processing](https://arxiv.org/abs/1212.3228). SCIS-ISIS.
2. 朱嘉豪等. 2022. [可规避文本信息拦截的“火星文”生成隐写系统](https://jcs.iie.ac.cn/xxaqxben/ch/reader/view_abstract.aspx?file_no=20220501). 信息安全学报.
3. Han, B., & Baldwin, T. 2011. [Lexical Normalisation of Short Text Messages: Makn Sens a #twitter](https://aclanthology.org/P11-1038/). ACL.
4. Baldwin, T., & Li, Y. 2015. [An In-depth Analysis of the Effect of Text Normalization in Social Media](https://aclanthology.org/N15-1045/). NAACL.
5. van der Goot, R., & van Noord, G. 2017. [MoNoise: Modeling Noise Using a Modular Normalization System](https://clinjournal.org/clinj/article/view/74). Computational Linguistics in the Netherlands Journal.
6. Lourentzou, I., Manghnani, K., & Zhai, C. 2019. [Adapting Sequence to Sequence Models for Text Normalization in Social Media](https://ojs.aaai.org/index.php/ICWSM/article/view/3234). ICWSM.
7. van der Goot, R., et al. 2021. [MultiLexNorm: A Shared Task on Multilingual Lexical Normalization](https://aclanthology.org/2021.wnut-1.55/). W-NUT.
8. Wenzek, G., et al. 2020. [CCNet: Extracting High Quality Monolingual Datasets from Web Crawl Data](https://aclanthology.org/2020.lrec-1.494/). LREC.
9. Penedo, G., et al. 2023. [The RefinedWeb Dataset for Falcon LLM: Outperforming Curated Corpora with Web Data, and Web Data Only](https://arxiv.org/abs/2306.01116).
10. Penedo, G., et al. 2024. [The FineWeb Datasets: Decanting the Web for the Finest Text Data at Scale](https://arxiv.org/abs/2406.17557). NeurIPS Datasets and Benchmarks.
11. Penedo, G., et al. 2025. [FineWeb2: One Pipeline to Scale Them All—Adapting Pre-Training Data Processing to Every Language](https://arxiv.org/abs/2506.20920).
12. Nguyen, T., et al. 2024. [CulturaX: A Cleaned, Enormous, and Multilingual Dataset for Large Language Models in 167 Languages](https://aclanthology.org/2024.lrec-main.377/). LREC-COLING.
13. Chen, J., et al. 2023. [ChineseWebText: Large-scale High-quality Chinese Web Text Extracted with Effective Evaluation Model](https://arxiv.org/abs/2311.01149).
14. Zhang, W., et al. 2024. [ChineseWebText 2.0: Large-Scale High-quality Chinese Web Text with Multi-dimensional and Fine-grained Information](https://arxiv.org/abs/2411.19668).
15. MOP-LIWU Community & MNBVC Team. 2023–. [MNBVC: Massive Never-ending BT Vast Chinese Corpus](https://github.com/esbatmop/MNBVC/blob/main/README.md). 项目说明；访问日期：2026-11-29.
16. Dodge, J., et al. 2021. [Documenting Large Webtext Corpora: A Case Study on the Colossal Clean Crawled Corpus](https://aclanthology.org/2021.emnlp-main.98/). EMNLP.
17. Gururangan, S., et al. 2022. [Whose Language Counts as High Quality? Measuring Language Ideologies in Text Data Selection](https://aclanthology.org/2022.emnlp-main.165/). EMNLP.
18. Kreutzer, J., et al. 2022. [Quality at a Glance: An Audit of Web-Crawled Multilingual Datasets](https://aclanthology.org/2022.tacl-1.4/). TACL.
19. Longpre, S., et al. 2024. [A Pretrainer’s Guide to Training Data: Measuring the Effects of Data Age, Domain Coverage, Quality, & Toxicity](https://aclanthology.org/2024.naacl-long.179/). NAACL.
20. Li, J., et al. 2024. [DataComp-LM: In Search of the Next Generation of Training Sets for Language Models](https://arxiv.org/abs/2406.11794). NeurIPS Datasets and Benchmarks.
21. Xue, L., et al. 2022. [ByT5: Towards a Token-Free Future with Pre-trained Byte-to-Byte Models](https://aclanthology.org/2022.tacl-1.17/). TACL.
22. Su, H., et al. 2022. [RoCBert: Robust Chinese Bert with Multimodal Contrastive Pretraining](https://aclanthology.org/2022.acl-long.65/). ACL.
23. Lee, K., et al. 2022. [Deduplicating Training Data Makes Language Models Better](https://aclanthology.org/2022.acl-long.577/). ACL.
24. Chen, D., et al. 2023. [Data-Juicer: A One-Stop Data Processing System for Large Language Models](https://arxiv.org/abs/2309.02033).
25. Soldaini, L., et al. 2024. [Dolma: An Open Corpus of Three Trillion Tokens for Language Model Pretraining Research](https://arxiv.org/abs/2402.00159). ACL.
26. Maddula, P. 2026. [Quad-State Safety Evaluation of Open-Weight Large Language Models on Non-Canonical Inputs](https://arxiv.org/abs/2610.09033). arXiv 预印本；页面注明已获 NeurIPS 2026 EvoRobust Workshop 接收。
