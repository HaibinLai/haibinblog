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
    <div class="legend"><span class="teal">F 前向</span><span class="indigo">B 反向</span><span class="striped">空闲</span></div>
    <div class="timeline" role="img" aria-label="两张 GPU 处理四个批次的十步 1F1B 时间线">
      <span class="row-id">时间</span>${numbers}${lanes}
      <div class="cursor"><i></i></div>
    </div>
    <div class="counts">
      ${[0,1].map(g=>`<div><span>GPU ${g} 已反向</span><b id="n${g}"></b>
      <div class="slices" id="s${g}"><i></i><i></i><i></i><i></i></div></div>`).join('')}
    </div>
    <div class="matrix">
      <span class="muted">操作结束后的版本</span><span>W₁</span><span>W₂</span>
      <b>PipeDream-Flush</b><output id="f0"></output><output id="f1"></output>
      <b>原始 PipeDream</b><output id="p0"></output><output id="p1"></output>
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
    if (t===10) return '四个批次都已完成反向。Flush 现在才做一次统一更新，原始 PipeDream 每张卡已更新四次。';
    if (t<3) return '流水线预热。两张卡都还没有完成反向传播，参数保持在 v0。';
    const g = t%2;
    return `GPU ${g} 完成 B${trace[g][t-1].id}。Flush 只累积梯度，原始 PipeDream 立即更新 W${sub[g+1]}。`;
  };
}

function chunks($, zone) {
  const layers = (start, stop) => range(4).map(i => {
    const a = start + i*stop;
    return `<span class="chunk"><b>${a}–${a+stop-1}</b><i></i></span>`;
  }).join('');
  zone.innerHTML = `
    <div class="routers" role="img" aria-label="同一份数据按层前进。普通调度经过四张卡一次，交错调度经过两次。">
      <div class="gpus">${range(4).map(i=>`<b>GPU ${i}</b>`).join('')}</div>
      <div class="series">普通 1F1B <span>每卡 4 层</span></div>
      <div class="track" id="one">${layers(1,4)}</div>
      <div class="series">Interleaved 1F1B <span>每卡 2 + 2 层</span></div>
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
      <label>Micro-batch 数
        <select aria-label="Micro-batch 数量"><option>4</option><option selected>8</option><option>16</option><option>32</option></select>
      </label>
      <div class="legend"><span class="teal">有效计算</span><span class="gold">气泡</span></div>
    </div>
    <div class="ratios" aria-live="polite">
      ${['普通','交错'].map((s,i)=>`<span>${s}</span><div class="meter"><i></i><i></i></div><b id="r${i}"></b>`).join('')}
    </div>
    <div class="ratio-key">右侧百分比 = 气泡时间 / 有效计算时间</div>`;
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
    return `第 ${2*t-1}–${2*t} 层 · 普通调度在 GPU ${Math.floor((t-1)/2)}，交错调度${t===5?'回到':'在'} GPU ${gpu}。`;
  };
}

// Dots are positions after an update, both on the same [0, 3] axis.
function gradient($, zone) {
  zone.innerHTML = `
    <div class="eta">
      <label for="rate">学习率 η　<output id="eta"></output></label>
      <input id="rate" type="range" min="1" max="10" value="2" step="1">
      <button class="play">重播一步</button>
    </div>
    <div class="descent" role="img" aria-label="从参数 3 出发，用梯度 3 和梯度 5 分别执行一次 SGD">
      <div class="axis"><span>0</span><span>1</span><span>2</span><span>起点 3</span></div>
      ${[3,5].map((g,i)=>`
        <div class="case case-${i}">
          <div class="axis-caption"><b>${i?'异步 PP':'普通 SGD'}</b><span>梯度 ${g}</span></div>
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
    $('.detail').textContent = `起点相同，走一步后，两个参数相差 ${number(2*eta)}。`;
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
      <div class="version">计算读取 <b class="read"></b></div>
      <div class="version">最新 W${sub[g+1]} <b class="latest"></b></div>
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
    <div class="watch">追踪第 2 个 Mini-batch <span>点选时间步查看读取版本</span></div>
    <div class="history">
      ${[[2,0],[4,1],[5,1],[6,0]].map(([t,g])=>{
        const op = trace[g][t-1];
        return `<button type="button" data-t="${t}" class="checkpoint ${op.pass}"><span>T${t} · ${op.op}</span><b>W${sub[g+1]} <em>v${op.read}</em></b></button>`;
      }).join('')}
    </div>`;
  const notes = [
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
      node.querySelector('.operation').textContent = id ? op + (pass==='F'?' 前向':' 反向') : '空闲';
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
  schedule: ['01','1F1B 何时更新权重？',schedule,10,1650],
  chunks: ['02','跟着一份数据走过 16 层',chunks,8,1300],
  gradient: ['03','同一个起点，两种梯度',gradient],
  versions: ['04','读哪一版，更新哪一版？',versions,10,2250]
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
          <button class="play">播放</button>
          <input class="seek" type="range" min="1" max="${total}" value="1" aria-label="选择${key==='chunks'?'层组':'时间步'}">
          <button class="prev" aria-label="上一步">上一步</button>
          <button class="next" aria-label="下一步">下一步</button>
        </footer>`:''}
      </section>`;
    const $ = sel=>host.querySelector(sel);
    const paint=render($,$('.stage'));
    let seen=false, t=1;
    const stop=()=>{
      clearInterval(this.clock);
      this.clock=null;
      if (total) $('.play').textContent=t===total?'重播':'播放';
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
      else if (!this.clock) $('.play').textContent='播放';
    };
    const play=()=>{
      if (!total) { paint(); return; }
      if (this.clock) { stop(); return; }
      if (t===total) show(1);
      this.clock=setInterval(()=>show(t+1),interval);
      $('.play').textContent='暂停';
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
