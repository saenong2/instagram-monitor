/* Independent analytics module. No API requests; uses loaded archive rows. */
const Analytics = (() => {
  const $ = id => document.getElementById(id);
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const MIN = 'group:minister', VICE = 'group:vice';
  const HAPPY = '행정중심복합도시건설청';
  const defaults = [MIN, VICE, HAPPY];
  const palette = ['#64748b','#b45309','#2563eb','#087f70','#8044b7','#c33965'];
  const metrics = [ ['count','게시물 수','개'], ['likes','평균 좋아요','개'], ['comments','평균 댓글','개'], ['views','영상 평균 조회수','회'] ];
  const aliases = {'행정중심복합도시건설청':'행복청','문화체육관광부':'문체부','국토교통부':'국토부','행정안전부':'행안부','농림축산식품부':'농식품부','과학기술정보통신부':'과기정통부','기후에너지환경부':'기후부','보건복지부':'복지부','식품의약품안전처':'식약처','국가데이터처':'데이터처','국민권익위원회':'권익위','중소벤처기업부':'중기부','기획예산처':'예산처','재정경제부':'재경부','성평등가족부':'성평등부','인사혁신처':'인사처','고용노동부':'고용부','국가보훈부':'보훈부','방위사업청':'방사청','우주항공청':'우주청','새만금개발청':'새만금청','국가유산청':'유산청','공정거래위원회':'공정위','개인정보보호위원회':'개인정보위','금융위원회':'금융위','방송미디어통신위원회':'방미통위'};
  const label = n => n===MIN?'장관급 평균':n===VICE?'차관급 평균':aliases[n]||n;
  const full = n => n===MIN||n===VICE?label(n):n;
  const iso = d => d.toISOString().slice(0,10);
  const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const day = s => new Date(s+'T00:00:00Z');
  const shift = (s,n) => iso(new Date(day(s).getTime()+n*86400000));
  const fmt = n => n===null?'미집계':Number(n).toLocaleString('ko-KR',{maximumFractionDigits:1});
  const compact = n => n===null?'—':n>=1e8?Number((n/1e8).toFixed(1))+'억':n>=10000?Number((n/10000).toFixed(1))+'만':fmt(n);
  let agencies=[], posts=[], selected=[], colors={}, mode='bar', period='30', notify=()=>{}, rendered=[];
  function save() { try {localStorage.setItem('ig.analytics.selection.v1',JSON.stringify({selected,colors}));}catch(e){} }
  function valid() { return [MIN,VICE,...agencies.map(a=>a.name)]; }
  function restore() {
    let saved;try{saved=JSON.parse(localStorage.getItem('ig.analytics.selection.v1'));}catch(e){}
    selected=(Array.isArray(saved?.selected)?saved.selected:defaults).filter((n,i,a)=>valid().includes(n)&&a.indexOf(n)===i).slice(0,6);
    colors={};
    if(selected.includes(HAPPY)) colors[HAPPY]=palette[2];
    [MIN,VICE,...selected].filter(n=>selected.includes(n)&&n!==HAPPY).forEach(n=>{if(colors[n])return;const candidate=saved?.colors?.[n]||({[MIN]:palette[0],[VICE]:palette[1]})[n]; colors[n]=palette.includes(candidate)&&!Object.values(colors).includes(candidate)?candidate:palette.find(c=>!Object.values(colors).includes(c));});
  }
  function add(n) { if(!valid().includes(n)||selected.includes(n)||selected.length>=6)return; if(n===HAPPY&&Object.values(colors).includes(palette[2])){const old=selected.find(x=>colors[x]===palette[2]);colors[old]=palette.find(c=>!Object.values(colors).includes(c));} selected.push(n);colors[n]=n===HAPPY?palette[2]:palette.find(c=>!Object.values(colors).includes(c)); save();draw(); }
  function remove(n) {selected=selected.filter(x=>x!==n);delete colors[n];save();draw();}
  function picker() {
    const q=$('analyticsSearch').value.trim().toLowerCase();
    const options=valid().filter(n=>!selected.includes(n)&&(!q||[full(n),label(n)].some(s=>s.toLowerCase().includes(q))));
    $('analyticsAdd').innerHTML='<option value="">'+(selected.length===6?'최대 6개 선택 완료':options.length?'기관 선택':'검색 결과 없음')+'</option>'+options.map(n=>`<option value="${esc(n)}">${esc(full(n))}</option>`).join('');
    $('analyticsAdd').disabled=selected.length>=6||!options.length;
    $('analyticsCount').textContent=selected.length+' / 6개 선택';
    $('analyticsChips').innerHTML=selected.map(n=>`<span class="analytics-chip"><span class="analytics-dot" style="background:${colors[n]}"></span><span>${esc(label(n))}</span><button type="button" data-remove="${esc(n)}" aria-label="${esc(label(n))} 삭제">×</button></span>`).join('');
  }
  function bounds() {const dates=posts.map(p=>p.date).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)).sort();return [dates[0]||today(),dates.at(-1)||today()];}
  function setPeriod(p,year) {
    period=p;const now=today(), [first]=bounds();
    if(p==='year'){ $('compareFrom').value=year+'-01-01';$('compareTo').value=year===now.slice(0,4)?now:year+'-12-31'; }
    else if(p==='all'){ $('compareFrom').value=first;$('compareTo').value=now; }
    else if(p!=='custom'){ $('compareFrom').value=shift(now,1-Number(p));$('compareTo').value=now; }
    if(p!=='year')$('analyticsYear').value='';
    document.querySelectorAll('#comparePeriodButtons button').forEach(b=>{b.classList.toggle('active',b.dataset.days===p);b.setAttribute('aria-pressed',String(b.dataset.days===p));});
    draw();notify();
  }
  function avg(nums) {return nums.length?nums.reduce((a,b)=>a+b,0)/nums.length:null;}
  function number(v) {return v===null||v===undefined||v===''||!Number.isFinite(Number(v))||Number(v)<0?null:Number(v);}
  function stats(rows) {
    const groups=new Map();
    for(const p of rows){if(!groups.has(p.agency))groups.set(p.agency,{count:0,likes:[],comments:[],views:[]});const g=groups.get(p.agency);g.count++;for(const k of ['likes','comments','views']){if(k==='views'&&p.type!=='VIDEO')continue;const v=number(p[k]);if(v!==null)g[k].push(v);}}
    const result=new Map([...groups].map(([n,g])=>[n,{count:g.count,likes:avg(g.likes),comments:avg(g.comments),views:avg(g.views)}]));
    for(const [id,level] of [[MIN,'장관급'],[VICE,'차관급']]){const members=agencies.filter(a=>a.level===level&&(id!==VICE||a.name!==HAPPY)).map(a=>result.get(a.name)).filter(Boolean);result.set(id,Object.fromEntries(metrics.map(([k])=>[k,avg(members.map(m=>m[k]).filter(v=>v!==null))])));}
    return result;
  }
  function ranges(from,to) {
    const count=Math.round((day(to)-day(from))/86400000)+1;
    if(count<=0)return [];
    const step=count<=7?1:7;const out=[];
    const monthly=period==='year'||period==='all'||count>120;
    let s=from;
    while(s<=to){let e;if(monthly){const d=day(s);e=iso(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)));}else{e=shift(s,step-1);}if(e>to)e=to;out.push({from:s,to:e,label:monthly?s.slice(0,7):s.slice(5).replace('-','.')});s=shift(e,1);}
    return out;
  }
  function chart(metric, series, buckets, large=false) {
    const [key,title,unit]=metric;
    const width=large?960:600,height=large?410:288,left=64,right=19,top=35,bottom=63,pw=width-left-right,ph=height-top-bottom;
    const max=Math.max(0,...series.flatMap(s=>s.values.filter(v=>v!==null))); const raw=Math.max(1,max*1.18)/4;const mag=10**Math.floor(Math.log10(raw));const tick=([1,2,2.5,5,10].find(x=>x>=raw/mag)||10)*mag;const ceiling=tick*4;const y=v=>top+ph-v/ceiling*ph;
    const grid=Array.from({length:5},(_,i)=>`<line x1="${left}" x2="${width-right}" y1="${y(tick*i)}" y2="${y(tick*i)}" stroke="#e5eaf1"/><text class="axis" x="${left-9}" y="${y(tick*i)+4}" text-anchor="end">${esc(compact(tick*i))}</text>`).join('');
    let body='';
    const tooltip=(n,v,b)=>`${full(n)} · ${b?' '+b.from+' ~ '+b.to:''} · ${title}: ${fmt(v)}${v===null?'':unit}`;
    if(mode==='bar') {const w=pw/Math.max(1,series.length),bw=Math.min(w*.62,76);body=series.map((s,i)=>{const v=s.values[0],x=left+w*(i+.5);return `<g tabindex="0" role="img" aria-label="${esc(tooltip(s.name,v))}"><title>${esc(tooltip(s.name,v))}</title>${v===null?'':`<rect x="${x-bw/2}" y="${y(v)}" width="${bw}" height="${Math.max(0,top+ph-y(v))}" rx="4" fill="${s.color}"/>`}<text x="${x}" y="${v===null?top+ph-10:Math.max(14,y(v)-8)}" text-anchor="middle" class="bar-value">${esc(compact(v))}</text><text class="axis bar-name" x="${x}" y="${top+ph+22}" text-anchor="middle">${esc(label(s.name).length>8?label(s.name).slice(0,7)+'…':label(s.name))}</text></g>`;}).join(''); }
    else {const x=i=>left+(buckets.length===1?pw/2:i*pw/(buckets.length-1));const stride=Math.max(1,Math.ceil(buckets.length/(large?12:7)));body=buckets.map((b,i)=>i%stride===0||i===buckets.length-1&&i%stride>=stride/2?`<text class="axis" x="${x(i)}" y="${top+ph+22}" text-anchor="middle">${esc(b.label)}</text>`:'').join(''); for(const s of series){let path='',prev=false;s.values.forEach((v,i)=>{if(v===null){prev=false;return;}path+=(prev?'L':'M')+x(i)+' '+y(v)+' ';prev=true;});body+=`<path d="${path}" fill="none" stroke="${s.color}" stroke-width="${s.name===HAPPY?3:2.3}" stroke-linejoin="round"/>`+s.values.map((v,i)=>v===null?'':`<circle tabindex="0" role="img" aria-label="${esc(tooltip(s.name,v,buckets[i]))}" cx="${x(i)}" cy="${y(v)}" r="4" fill="${s.color}" stroke="white" stroke-width="1"><title>${esc(tooltip(s.name,v,buckets[i]))}</title></circle>`).join('');}}
    const empty=!series.some(s=>s.values.some(v=>v!==null));
    return `<article class="analytics-chart"><div class="analytics-chart-head"><h3>${title}<span> · ${unit}</span></h3>${large?'':`<button class="analytics-enlarge" type="button" data-enlarge="${key}" aria-label="${title} 확대">⤢ 확대</button>`}</div><div class="analytics-svg"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${title} ${mode==='bar'?'성과 비교':'성과 추이'}">${grid}${body}${empty?`<text x="${width/2}" y="${height/2}" text-anchor="middle" class="axis">수집된 데이터가 없습니다.</text>`:''}</svg></div><div class="analytics-chart-legend">${series.map(s=>`<span><i style="background:${s.color}"></i>${esc(label(s.name))}${mode==='bar'?' <b>'+fmt(s.values[0])+(s.values[0]===null?'':unit)+'</b>':''}</span>`).join('')}</div></article>`;
  }
  function draw() {
    picker();const from=$('compareFrom').value,to=$('compareTo').value;
    $('analyticsPeriodLabel').textContent=`집계 기간: ${from||'—'} ~ ${to||'—'} · ${mode==='bar'?'기간 전체 성과 비교':period==='year'||period==='all'||from&&to&&(day(to)-day(from))/86400000>=120?'월별 추이':from&&to&&(day(to)-day(from))/86400000<7?'일별 추이':'주별 추이'}`;
    if(!from||!to||from>to||!selected.length){$('analyticsCharts').innerHTML=`<div class="analytics-empty">${!selected.length?'비교 대상을 추가해 주세요.':'시작일과 종료일을 확인해 주세요.'}</div>`;rendered=[];return;}
    const event=$('compareEvent').value;const rows=posts.filter(p=>p.date>=from&&p.date<=to&&(event==='all'||(event==='only')===String(p.caption||'').includes('이벤트')));
    const buckets=mode==='bar'?[{from,to}]:ranges(from,to);
    const data=buckets.map(b=>stats(rows.filter(p=>p.date>=b.from&&p.date<=b.to)));
    rendered=metrics.map(m=>({m,buckets,series:selected.map(name=>({name,color:colors[name],values:data.map(d=>d.get(name)?.[m[0]]??null)}))}));
    $('analyticsCharts').innerHTML=rendered.map(r=>chart(r.m,r.series,r.buckets)).join('');
    if($('analyticsDialog').open){const r=rendered.find(r=>r.m[0]===$('analyticsDialog').dataset.metric);if(r)$('analyticsLargeChart').innerHTML=chart(r.m,r.series,r.buckets,true);else $('analyticsDialog').close();}
  }
  function init(data){agencies=data.agencies;posts=data.posts;notify=data.onChange;restore();const years=[...new Set([today().slice(0,4),...posts.map(p=>p.date.slice(0,4)).filter(y=>/^20\d{2}$/.test(y))])].sort().reverse();$('analyticsYear').innerHTML='<option value="">연도 선택</option>'+years.map(y=>`<option value="${y}">${y}년</option>`).join('');
    $('analyticsMode').onclick=e=>{const b=e.target.closest('[data-mode]');if(!b)return;mode=b.dataset.mode;document.querySelectorAll('#analyticsMode button').forEach(el=>{el.classList.toggle('active',el===b);el.setAttribute('aria-pressed',String(el===b));});draw();};
    $('comparePeriodButtons').onclick=e=>{const b=e.target.closest('[data-days]');if(b)setPeriod(b.dataset.days);};
    $('analyticsYear').onchange=e=>{if(e.target.value)setPeriod('year',e.target.value);};
    ['compareFrom','compareTo'].forEach(id=>$(id).onchange=()=>setPeriod('custom'));
    $('compareEvent').onchange=()=>{draw();notify();};
    $('analyticsSearch').oninput=picker;$('analyticsAdd').onchange=e=>add(e.target.value);
    $('analyticsChips').onclick=e=>{const b=e.target.closest('[data-remove]');if(b)remove(b.dataset.remove);};
    $('analyticsReset').onclick=()=>{selected=defaults.filter(n=>valid().includes(n));colors={[MIN]:palette[0],[VICE]:palette[1],[HAPPY]:palette[2]};save();draw();};
    $('analyticsCharts').onclick=e=>{const b=e.target.closest('[data-enlarge]');if(!b)return;const r=rendered.find(r=>r.m[0]===b.dataset.enlarge);if(r){$('analyticsDialog').dataset.metric=b.dataset.enlarge;$('analyticsLargeChart').innerHTML=chart(r.m,r.series,r.buckets,true);$('analyticsDialog').showModal();}};
    $('analyticsClose').onclick=()=>$('analyticsDialog').close();setPeriod('30');
  }
  return {init,stats,ranges};
})();
