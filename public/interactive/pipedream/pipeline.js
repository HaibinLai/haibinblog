// Every entry is a completed time slot. Save the version seen on each
// forward pass so seeking has exactly the same result as sequential playback.
const trace = [
  ['F1', 'F2', '·', 'B1', 'F3', 'B2', 'F4', 'B3', '·', 'B4'],
  ['·', 'F1', 'B1', 'F2', 'B2', 'F3', 'B3', 'F4', 'B4', '·']
].map(row => {
  const stash = new Map();
  let latest = 0;
  return row.map(op => {
    const [pass, id] = op;
    const before = latest;
    if (pass === 'F') stash.set(id, before);
    const read = stash.get(id);
    if (pass === 'B') { latest++; stash.delete(id); }
    return { op, pass, id, read, before, latest };
  });
});

const english = document.documentElement.lang === 'en';
const localize = (zh, en) => english ? en : zh;
const sub = '₀₁₂₃₄';
const range = n => Array.from({length: n}, (_, i) => i);
const percent = x => Number((x * 100).toFixed(4)) + '%';
const css = new URL('./pipeline.css', import.meta.url).href;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const fill = (el, fraction) => { el.style.transform = 'scaleX(' + fraction + ')'; };

function schedule($, zone) {
  const numbers = range(10).map(i => `<span>${i+1}</span>`).join('');
  const lanes = trace.map((row, i) => `
    <span class="row-id">GPU ${i}</span>${row.map(({op,pass}) =>
      `<span class="tile ${pass === '·' ? 'idle' : pass}">${op}</span>`).join('')}`).join('');
  zone.innerHTML = `
    <div class="legend"><span class="teal">${localize('F 前向', 'F Forward')}</span><span class="indigo">${localize('B 反向', 'B Backward')}</span><span class="striped">${localize('空闲', 'Idle')}</span></div>
    <div class="timeline" role="img" aria-label="${localize('两张 GPU 处理四个批次的十步 1F1B 时间线', 'Ten steps of 1F1B for four batches on two GPUs')}">
      <span class="row-id">${localize('时间', 'Step')}</span>${numbers}${lanes}
      <div class="cursor"><i></i></div>
    </div>
    <div class="counts">
      ${[0,1].map(g=>`<div><span>GPU ${g} ${localize('已反向', 'backprop')}</span><b id="n${g}"></b>
      <div class="slices" id="s${g}"><i></i><i></i><i></i><i></i></div></div>`).join('')}
    </div>
    <div class="matrix">
      <span class="muted">${localize('操作结束后的版本', 'After this step')}</span><span>W₁</span><span>W₂</span>
      <b>PipeDream-Flush</b><output id="f0"></output><output id="f1"></output>
      <b>${localize('原始 PipeDream', 'Original PipeDream')}</b><output id="p0"></output><output id="p1"></output>
    </div>`;
  const chips = [...zone.querySelectorAll('.tile')];
  return t => {
    $('.cursor i').style.transform = 'translateX(' + (t - 1) * 100 + '%)';
    chips.forEach((el,i) => {
      el.classList.toggle('active', i%10 === t-1);
      el.classList.toggle('future', i%10 >= t);
    });
    trace.forEach((row,g) => {
      const {latest,before} = row[t-1];
      $('#n'+g).textContent = latest + ' / 4';
      [...$('#s'+g).children].forEach((s,i) => s.classList.toggle('filled', i < latest));
      for (const tag of ['f','p']) {
        const el = $('#'+tag+g);
        el.textContent = 'v' + (tag==='f' ? Number(t===10) : latest);
        el.classList.toggle('fresh',tag==='f' ? t===10 : latest!==before);
      }
    });
    if (t===10) return localize(
      '四个批次都已完成反向。Flush 现在才做一次统一更新，原始 PipeDream 每张卡已更新四次。',
      'All four batches have finished backpropagation. Flush updates both stages once. With the original PipeDream, each GPU has already updated four times.',
    );
    if (t<3) return localize(
      '流水线预热。两张卡都还没有完成反向传播，参数保持在 v0。',
      'The pipeline is warming up. Neither GPU has finished a backward pass, so both sets of weights are still at v0.',
    );
    const g = t%2;
    if (english) return `GPU ${g} finishes B${trace[g][t-1].id}. Flush accumulates the gradient. PipeDream updates W${sub[g+1]} immediately.`;
    return `GPU ${g} 完成 B${trace[g][t-1].id}。Flush 只累积梯度，原始 PipeDream 立即更新 W${sub[g+1]}。`;
  };
}

function chunks($, zone) {
  const layers = (start, stop) => range(4).map(i => {
    const a = start + i*stop;
    return `<span class="chunk"><b>${a}–${a+stop-1}</b><i></i></span>`;
  }).join('');
  zone.innerHTML = `
    <div class="routers" role="img" aria-label="${localize('同一份数据按层前进。普通调度经过四张卡一次，交错调度经过两次。', 'A micro-batch visits four GPUs once in the standard schedule and twice with interleaving.')}">
      <div class="gpus">${range(4).map(i=>`<b>GPU ${i}</b>`).join('')}</div>
      <div class="series">${localize('普通 1F1B', 'Standard 1F1B')} <span>${localize('每卡 4 层', '4 layers per GPU')}</span></div>
      <div class="track" id="one">${layers(1,4)}</div>
      <div class="series">Interleaved 1F1B <span>${localize('每卡 2 + 2 层', '2 + 2 layers per GPU')}</span></div>
      <div id="two">
        <div class="track">${layers(1,2)}</div>
        <svg class="loop" viewBox="0 0 400 32" preserveAspectRatio="none" aria-hidden="true">
          <path d="M350 0V7Q350 15 342 15H58Q50 15 50 23V29" />
          <path class="pulse" pathLength="1" d="M350 0V7Q350 15 342 15H58Q50 15 50 23V29" />
          <path d="M45 24L50 30L55 24" />
        </svg>
        <div class="track">${layers(9,2)}</div>
      </div>
    </div>
    <div class="subbar">
      <label>${localize('Micro-batch 数', 'Micro-batches')}
        <select aria-label="${localize('Micro-batch 数量', 'Number of micro-batches')}"><option>4</option><option selected>8</option><option>16</option><option>32</option></select>
      </label>
      <div class="legend"><span class="teal">${localize('有效计算', 'Compute')}</span><span class="gold">${localize('气泡', 'Bubbles')}</span></div>
    </div>
    <div class="ratios" aria-live="polite">
      ${localize(['普通','交错'], ['Standard','Interleaved']).map((s,i)=>`<span>${s}</span><div class="meter"><i></i><i></i></div><b id="r${i}"></b>`).join('')}
    </div>
    <div class="ratio-key">${localize('右侧百分比 = 气泡时间 / 有效计算时间', 'Percentages show bubble time divided by compute time.')}</div>`;
  // Same time scale on both rows. The denominator for the label excludes bubbles.
  const compare = () => {
    const m = +$('select').value;
    const total = m + 3;
    zone.querySelectorAll('.meter').forEach((el, i) => {
      const bubble = 3 / (i+1);
      el.children[0].style.width = percent(m / total);
      el.children[1].style.width = percent(bubble / total);
      $('#r'+i).textContent = percent(bubble / m);
    });
  };
  $('select').onchange = compare;
  compare();
  return t => {
    for (const id of ['one','two']) {
      const stride = id==='one' ? 2 : 1;
      $('#'+id).querySelectorAll('.chunk').forEach((el,i) => {
        const frac = Math.min(1, Math.max(0, t/stride-i));
        el.classList.toggle('active',Math.ceil(t/stride)===i+1);
        el.classList.toggle('done',frac===1);
        fill(el.querySelector('i'),frac);
      });
    }
    $('.loop').classList.toggle('cross',t>=5);
    const gpu = (t-1)%4;
    if (english) return `Layers ${2*t-1}–${2*t} run on GPU ${Math.floor((t-1)/2)} in the standard schedule. The interleaved schedule ${t===5?'returns to':'uses'} GPU ${gpu}.`;
    return `第 ${2*t-1}–${2*t} 层 · 普通调度在 GPU ${Math.floor((t-1)/2)}，交错调度${t===5?'回到':'在'} GPU ${gpu}。`;
  };
}

// Dots are positions after an update, both on the same [0, 3] axis.
function gradient($, zone) {
  zone.innerHTML = `
    <div class="eta">
      <label for="rate">${localize('学习率 η　', 'Step size η ')}<output id="eta"></output></label>
      <input id="rate" type="range" min="1" max="10" value="2" step="1">
      <button class="play">${localize('重播一步', 'Replay')}</button>
    </div>
    <div class="descent" role="img" aria-label="${localize('从参数 3 出发，用梯度 3 和梯度 5 分别执行一次 SGD', 'One SGD step from 3, using gradients of 3 and 5')}">
      <div class="axis"><span>0</span><span>1</span><span>2</span><span>${localize('起点 3', 'Start at 3')}</span></div>
      ${[3,5].map((g,i)=>`
        <div class="case case-${i}">
          <div class="axis-caption"><b>${i ? localize('异步 PP', 'Async PP') : localize('普通 SGD', 'Standard SGD')}</b><span>${localize('梯度', 'Gradient')} ${g}</span></div>
          <div class="rail"><div class="trail"></div><div class="bead"></div></div>
          <div class="val"></div>
        </div>`).join('')}
    </div>`;
  const slider = $('#rate');
  const paint = restart => {
    const eta = +slider.value / 20;
    $('#eta').textContent = eta.toFixed(2);
    slider.setAttribute('aria-valuetext',eta.toFixed(2));
    const number = n => Number(n.toFixed(2));
    [3,5].forEach((g,i)=>{
      const result = 3-eta*g;
      const col = $('.case-'+i);
      const bead = col.querySelector('.bead');
      const trail = col.querySelector('.trail');
      const startAt = restart ? 1 : parseFloat(bead.style.left || '100')/100;
      const endAt = result/3;
      bead.style.left = percent(endAt);
      fill(trail,1-endAt);
      for (const x of [bead,trail]) x.getAnimations().forEach(anim=>anim.cancel());
      if (!reduced.matches) {
        const timing = {duration:restart?1150:220, easing:'cubic-bezier(.3,.1,.25,1)'};
        bead.animate([{left:percent(startAt)},{left:percent(endAt)}],timing);
        trail.animate([{transform:`scaleX(${1-startAt})`},{transform:`scaleX(${1-endAt})`}],timing);
      }
      col.querySelector('.val').innerHTML = `3 − ${eta.toFixed(2)} × ${g} = <b>${number(result)}</b>`;
    });
    $('.detail').textContent = english
      ? `Both updates start at 3. After one step, the two values differ by ${number(2*eta)}.`
      : `起点相同，走一步后，两个参数相差 ${number(2*eta)}。`;
  };
  slider.oninput = () => paint(false);
  $('.play').onclick = () => paint(true);
  paint(false);
  return () => paint(true);
}

function versions($, zone) {
  const device = g=>`<div class="device" id="gpu${g}">
      <div class="device-id">GPU ${g}<i></i></div>
      <div class="operation"></div>
      <div class="version">${localize('计算读取', 'Read')} <b class="read"></b></div>
      <div class="version">${localize('最新', 'Latest')} W${sub[g+1]} <b class="latest"></b></div>
    </div>`;
  zone.innerHTML = `
    <div class="devices">
      ${device(0)}
      <div class="bus">
        <div class="signal F"><b></b><div><i></i></div></div>
        <div class="signal B"><div><i></i></div><b></b></div>
      </div>
      ${device(1)}
    </div>
    <div class="watch">${localize('追踪第 2 个 Mini-batch', 'Follow mini-batch 2')} <span>${localize('点选时间步查看读取版本', 'Select a step to see which version it reads.')}</span></div>
    <div class="history">
      ${[[2,0],[4,1],[5,1],[6,0]].map(([t,g])=>{
        const op = trace[g][t-1];
        return `<button type="button" data-t="${t}" class="checkpoint ${op.pass}"><span>T${t} · ${op.op}</span><b>W${sub[g+1]} <em>v${op.read}</em></b></button>`;
      }).join('')}
    </div>`;
  const notes = english ? [
    'GPU 0 stashes W₁ v0 for batch 1 and sends activation h₁ to GPU 1.',
    'Batch 2 also reads W₁ v0 on the forward pass. Keep that version for later.',
    'GPU 1 has updated W₂ to v1. GPU 0 is still waiting for the gradient from batch 1.',
    'Batch 2 reads W₂ v1 on GPU 1. It used W₁ v0 on GPU 0.',
    'GPU 1 computes the gradient for batch 2 with W₂ v1, updates W₂ to v2, and sends δ₂ back.',
    'GPU 0 computes the gradient with v0 from T2. It applies that gradient to v1 and gets v2.',
    'GPU 1 finishes the backward pass for batch 3. GPU 0 starts the forward pass for batch 4.',
    'GPU 0 retrieves v1 for batch 3 and applies the update to v2. Both GPUs are now at v3.',
    'GPU 1 has finished all four backward passes. The last activation gradient, δ₄, is on its way back.',
    'GPU 0 retrieves v2 for batch 4. Both GPUs have now completed four updates.'
  ] : [
    'GPU 0 保存第 1 批的 W₁ v0，把激活 h₁ 送到 GPU 1。',
    '第 2 批前向也读取 W₁ v0。先把这个版本留住。',
    'GPU 1 已更新到 W₂ v1。GPU 0 还在等第 1 批的梯度。',
    '第 2 批进入 GPU 1，读到 W₂ v1。它在 GPU 0 读的是 W₁ v0。',
    'GPU 1 用 W₂ v1 算出第 2 批的梯度，更新到 v2，并把 δ₂ 传回。',
    'GPU 0 取回 T2 保存的 v0 算梯度，再把梯度用到 v1 上，得到 v2。',
    'GPU 1 完成第 3 批反向，GPU 0 开始第 4 批前向。',
    '第 3 批在 GPU 0 读回 v1，更新的是 v2。两张卡现在都到了 v3。',
    'GPU 1 已完成全部反向。最后一份梯度 δ₄ 正在传回。',
    'GPU 0 取回第 4 批的 v2。两张卡分别完成了四次更新。'
  ];
  // Follow the stored copy from its forward pass back to the GPU on backward.
  let flight;
  const moveCopy = t => {
    if (flight) { flight.remove(); flight=null; }
    if (reduced.matches || ![2,4,5,6].includes(t)) return;
    const gpu = t===2 || t===6 ? 0 : 1;
    const version = $('#gpu'+gpu+' .read');
    const saved = $(gpu ? '[data-t="4"] em' : '[data-t="2"] em');
    const [from,to] = (t<5 ? [version,saved] : [saved,version]).map(el=>el.getBoundingClientRect());
    const bounds = zone.getBoundingClientRect();
    const token = document.createElement('span');
    token.className='copy';
    token.textContent=saved.textContent;
    zone.append(token);
    flight=token;
    const point = (box,scale) => ({
      transform:`translate(${box.left+box.width/2-bounds.left}px,${box.top+box.height/2-bounds.top}px) translate(-50%,-50%) scale(${scale})`
    });
    const journey=token.animate([point(from,.8),point(to,1)],{duration:850,easing:'ease-in-out'});
    journey.onfinish=()=>token.remove();
  };
  return t=>{
    trace.forEach((row,g)=>{
      const {pass,op,id,read,before,latest} = row[t-1];
      const node = $('#gpu'+g);
      node.dataset.op = pass;
      node.querySelector('.operation').textContent = id ? op + (pass==='F' ? localize(' 前向',' Forward') : localize(' 反向',' Backward')) : localize('空闲','Idle');
      node.querySelector('.read').textContent = id ? 'v'+read : '—';
      node.querySelector('.read').classList.toggle('old',read < before);
      node.querySelector('.latest').textContent = before!==latest ? `v${before} → v${latest}` : 'v'+latest;
      node.querySelector('.latest').classList.toggle('fresh',before!==latest);
      const channel = $(g?'.signal.B':'.signal.F');
      const active = g ? pass==='B' : pass==='F';
      channel.classList.toggle('on',active);
      channel.querySelector('b').textContent = g ? (active?'← δ'+sub[id]:'← δ') : (active?'h'+sub[id]+' →':'h →');
      const point=channel.querySelector('i');
      point.getAnimations().forEach(anim=>anim.cancel());
      if (active && !reduced.matches) point.animate(
        [{left:g?'100%':'0%'},{left:g?'0%':'100%'}],
        {duration:880,easing:'ease-in-out',fill:'forwards'}
      );
    });
    zone.querySelectorAll('.checkpoint').forEach(el=>{
      el.classList.toggle('reached', t>=+el.dataset.t);
      el.classList.toggle('current', t===+el.dataset.t);
    });
    moveCopy(t);
    return notes[t-1];
  };
}

const demos = {
  schedule: ['01',localize('1F1B 何时更新权重？', 'When do weights change under 1F1B?'),schedule,10,1650],
  chunks: ['02',localize('跟着一份数据走过 16 层', 'Follow one micro-batch through 16 layers'),chunks,8,1300],
  gradient: ['03',localize('同一个起点，两种梯度', 'One starting point, two gradients'),gradient],
  versions: ['04',localize('读哪一版，更新哪一版？', 'Which weights do we read and update?'),versions,10,2250]
};

class PipelineLab extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const key = this.getAttribute('scene');
    if (!Object.hasOwn(demos,key)) return;
    const [number,title,render,total,interval] = demos[key];
    const host = this.attachShadow({mode:'open'});
    host.innerHTML = `<link rel="stylesheet" href="${css}">
      <section aria-label="${title}">
        <header><span class="serial">${number}</span><strong>${title}</strong><b class="time"></b></header>
        <div class="stage"></div>
        <div class="detail" aria-live="polite" aria-atomic="true"></div>
        ${total?`<footer>
          <button class="play">${localize('播放', 'Play')}</button>
          <input class="seek" type="range" min="1" max="${total}" value="1" aria-label="${key==='chunks' ? localize('选择层组', 'Choose a layer group') : localize('选择时间步', 'Choose a time step')}">
          <button class="prev" aria-label="${localize('上一步', 'Previous')}">${localize('上一步', 'Previous')}</button>
          <button class="next" aria-label="${localize('下一步', 'Next')}">${localize('下一步', 'Next')}</button>
        </footer>`:''}
      </section>`;
    const $ = sel=>host.querySelector(sel);
    const paint=render($,$('.stage'));
    let seen=false, t=1;
    const stop=()=>{
      clearInterval(this.clock);
      this.clock=null;
      if (total) $('.play').textContent=t===total?localize('重播', 'Replay'):localize('播放', 'Play');
    };
    const show = value=>{
      t=Math.min(total,Math.max(1,value));
      const label = key==='chunks'?`L${2*t-1}–${2*t}`:`T${t} / ${total}`;
      $('.time').textContent=label;
      $('.seek').value=t;
      $('.seek').setAttribute('aria-valuetext',label);
      $('.prev').disabled=t===1;
      $('.next').disabled=t===total;
      $('.detail').textContent=paint(t);
      if (t===total) stop();
      else if (!this.clock) $('.play').textContent=localize('播放', 'Play');
    };
    const play=()=>{
      if (!total) { paint(); return; }
      if (this.clock) { stop(); return; }
      if (t===total) show(1);
      this.clock=setInterval(()=>show(t+1),interval);
      $('.play').textContent=localize('暂停', 'Pause');
    };
    host.addEventListener('pointerdown',()=>{seen=true;});
    host.addEventListener('keydown',()=>{seen=true;});
    if (total) {
      $('.next').onclick=()=>{stop();show(t+1);};
      $('.prev').onclick=()=>{stop();show(t-1);};
      $('.seek').oninput=e=>{stop();show(+e.target.value);};
      host.querySelectorAll('button[data-t]').forEach(button=>{
        button.onclick=()=>{stop();show(+button.dataset.t);};
      });
      $('.play').onclick=play;
      show(1);
    }
    // Play once when a reader reaches the figure; manual navigation always wins.
    this.observer=new IntersectionObserver(([entry])=>{
      if (entry.intersectionRatio<0.1) stop();
      if (entry.intersectionRatio>=0.6 && !seen) {
        seen=true;
        if (!reduced.matches && !document.hidden) play();
      }
    },{threshold:[0,0.1,0.6]});
    this.observer.observe(this);
    this.onVisibility=()=>{if(document.hidden) stop();};
    document.addEventListener('visibilitychange',this.onVisibility);
  }
  disconnectedCallback(){
    clearInterval(this.clock);
    this.observer?.disconnect();
    if(this.onVisibility) document.removeEventListener('visibilitychange',this.onVisibility);
  }
}
customElements.define('pd-lab',PipelineLab);
