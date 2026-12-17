"use strict";
const $ = id => document.getElementById(id);
const month = n => Math.floor(n / 12) + "-" + String(n % 12 + 1).padStart(2, "0");
const label = m => m.replace("-", ".");
const number = (v, digits = 1) => v == null ? "—" : v.toLocaleString("ko-KR", {
  minimumFractionDigits: digits, maximumFractionDigits: digits
});
const change = (v, unit = "%") => v == null ? "—" : (v > 0 ? "+" : "") + number(v) + unit;
const latest = (rows, key) => rows.findLast(r => r[key] != null);
const format = {
  p: v => number(v), c: v => v == null ? "—" : "$" + number(v, 0),
  py: v => change(v), cy: v => change(v), g: v => change(v, "%p"), s: v => change(v)
};
const colors = {p:"var(--s-price)",py:"var(--s-price)",c:"var(--s-spread2)",
                cy:"var(--s-spread2)",g:"var(--s-spread)",s:"var(--up)"};
const charts = [
  ["prices", ["p","c"], ["변압기 PPI (좌, 2000년=100)","구리 (우, $/톤)"], true],
  ["growth", ["py","cy"], ["변압기 PPI (%)","구리 (%)"], false],
  ["gap", ["g"], ["PPI 상승률 − 구리 상승률 (%p)"], false],
  ["stock", ["py","s"], ["변압기 PPI (좌, %)","효성중공업 (우, %)"], true]
];

function monthly({ppi, copper, stockYoY}) {
  const base = Array.from({length:12}, (_, i) => ppi[month(24000+i)]).reduce((a,b)=>a+b) / 12;
  if (!(base > 0)) throw Error("PPI 기준값 누락");
  const end = [...Object.keys(ppi), ...Object.keys(copper), ...Object.keys(stockYoY)].sort().pop();
  const result = [];
  for (let i=24000; month(i)<=end; i++) {
    const m=month(i), before=month(i-12);
    const yoy = data => data[m] && data[before] ? (data[m] / data[before] - 1) * 100 : null;
    const py=yoy(ppi), cy=yoy(copper);
    result.push({m, p:ppi[m] ? 100 * ppi[m] / base : null, c:copper[m] ?? null,
      py, cy, g:py == null || cy == null ? null : py-cy, s:stockYoY[m] ?? null});
  }
  return result;
}

function summary(rows) {
  const p=latest(rows,"p"), c=latest(rows,"c"), g=latest(rows,"g"), s=latest(rows,"s");
  $("status").textContent = "PPI·구리 비교 기준 " + label(g.m) + "  ·  월별 추이";
  $("metrics").innerHTML = [
    ["변압기 PPI",p,format.p(p.p),"YoY " + change(p.py), "p"],
    ["구리 가격",c,format.c(c.c),"YoY " + change(c.cy) + " · 톤당", "c"],
    ["상승률 차이",g,format.g(g.g),"변압기 PPI − 구리", "g"],
    ["효성중공업",s,format.s(s.s),"월말 주가 YoY", "s"]
  ].map(([name,row,value,sub,key]) =>
    '<article><div class="stat">'+name+'<small>'+label(row.m)+'</small></div><strong>'+value+
    '</strong><b style="color:'+colors[key]+'">'+sub+'</b></article>').join("");
}

// 등락률은 0을 포함하고, 서로 다른 두 축의 등락률도 0의 높이를 맞춘다.
function scale(values, zero, below) {
  if (!values.length) return {min:0,step:1};
  let lo=Math.min(...values), hi=Math.max(...values);
  const stepFor = x => {
    const power=10**Math.floor(Math.log10(Math.max(0.01,x)));
    return [1,1.25,1.5,2,2.5,3,4,5,6,7.5,8,10].find(k=>k*power>=x)*power || power*10;
  };
  if (zero) {
    lo=Math.min(lo,0); hi=Math.max(hi,0);
    const n=below ?? Math.round(4 * -lo / (hi-lo || 1));
    const neg=Math.max(lo<0?1:0,Math.min(hi>0?3:4,n));
    const step=stepFor(Math.max(-lo/(neg||1),hi/(4-neg||1),0.1));
    return {min:-neg*step,step};
  }
  const step=stepFor((hi-lo || hi*0.04) / 3);
  return {min:Math.max(0, Math.floor(lo/step)*step),step};
}

function draw([id,keys,names,dual], data) {
  const plot=$(id);
  const rows=id==="stock" ? data.filter(r=>r.m>="2019-07") : data;
  const w=plot.clientWidth, h=w<390?202:228;
  const left=40, right=w-(dual?(id==="prices"?51:38):9), top=16, bottom=h-29;
  const x=i=>left+i*(right-left)/Math.max(1,rows.length-1);
  const sets=keys.map(k=>rows.map(r=>r[k]).filter(v=>v!=null));
  const all=sets.flat();
  const neg=id==="stock" ? (Math.min(...all)<0 ? (Math.max(...all)>0 ? 1:4):0) : undefined;
  const axes=dual ? sets.map(set=>scale(set,id==="stock",neg)) : [scale(all,true)];
  const y=(val,j)=>{const a=axes[dual?j:0];return bottom-(bottom-top)*(val-a.min)/(4*a.step);};
  let svg="";
  for(let i=0;i<=4;i++) {
    const yy=bottom-(bottom-top)*i/4;
    const zero=id!=="prices" && Math.abs(axes[0].min+i*axes[0].step)<1e-7;
    svg+='<path d="M'+left+' '+yy+'H'+right+'" stroke="var(--'+(zero?'muted':'line')+')" '+(zero?'stroke-dasharray="4 3"':'')+'/>';
    axes.forEach((a,j)=>{
      const val=+(a.min+i*a.step).toFixed(3);
      svg+='<text x="'+(j?right+6:left-6)+'" y="'+(yy+4)+'" text-anchor="'+(j?'start':'end')+'">'+val.toLocaleString("en-US")+'</text>';
    });
  }
  const n=Math.max(2,Math.min(6,Math.floor((right-left)/65)+1));
  for(let i=0;i<n;i++){
    const index=Math.round((rows.length-1)*i/(n-1));
    svg+='<text x="'+x(index)+'" y="'+(h-7)+'" text-anchor="'+(i===0?'start':i===n-1?'end':'middle')+'">'+label(rows[index].m)+'</text>';
  }
  keys.forEach((key,j)=>{
    let path="",move=true;
    rows.forEach((row,i)=>{
      if(row[key]==null){move=true;return;}
      path+=(move?"M":"L")+x(i).toFixed(2)+" "+y(row[key],j).toFixed(2);
      move=false;
    });
    svg+='<path d="'+path+'" fill="none" stroke="'+colors[key]+'" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>';
  });
  plot.innerHTML='<div class="legend">'+names.map((name,i)=>'<span style="--color:'+colors[keys[i]]+'">'+name+'</span>').join("")+
    '</div><svg viewBox="0 0 '+w+' '+h+'" tabindex="0" role="slider" aria-label="'+plot.parentElement.querySelector("h2").textContent+
    ' 월 선택" aria-valuemin="1" aria-valuemax="'+rows.length+'">'+svg+'<g></g></svg><div class="values"></div>';
  const graph=plot.querySelector("svg"), cursor=graph.querySelector("g");
  const last=rows.findLastIndex(row=>keys.every(k=>row[k]!=null));
  const initial=last<0 ? rows.length-1:last;
  let current=initial;
  function show(i){
    current=Math.max(0,Math.min(rows.length-1,i));
    const row=rows[current], xx=x(current);
    cursor.innerHTML='<path stroke="var(--muted)" stroke-dasharray="3 4" d="M'+xx+' '+top+'V'+bottom+'"/>'+
      keys.map((k,j)=>row[k]==null?"":'<circle cx="'+xx+'" cy="'+y(row[k],j)+'" r="4" fill="'+colors[k]+'" stroke="var(--surface)" stroke-width="1.5"/>').join("");
    const values=keys.map(k=>format[k](row[k]));
    plot.querySelector(".values").innerHTML='<time>'+label(row.m)+'</time>'+
      values.map((value,j)=>'<b style="color:'+colors[keys[j]]+'">'+value+'</b>').join("");
    graph.setAttribute("aria-valuenow",current+1);
    graph.setAttribute("aria-valuetext",row.m+" "+values.map((v,j)=>names[j]+" "+v).join(", "));
  }
  const select=e=>show(Math.round((e.clientX-graph.getBoundingClientRect().left-left)/(right-left)*(rows.length-1)));
  graph.onpointerdown=graph.onpointermove=select;
  graph.onpointerleave=e=>{if(e.pointerType==="mouse") show(initial);};
  graph.onkeydown=e=>{
    const positions={ArrowLeft:current-1,ArrowRight:current+1,Home:0,End:rows.length-1};
    if(Object.hasOwn(positions,e.key)){e.preventDefault();show(positions[e.key]);}
  };
  show(initial);
}

function display(data) {
  const rows=monthly(data);
  summary(rows);
  $("dashboard").hidden=false;
  const buttons=document.querySelectorAll("[data-years]");
  let selected=rows;
  const paint=()=>charts.forEach(chart=>draw(chart,selected));
  function range(years) {
    buttons.forEach(b=>b.setAttribute("aria-pressed",Number(b.dataset.years)===years));
    selected=rows.slice(-12*years);
    paint();
    $("rows").innerHTML=selected.slice().reverse().map(row=>
      "<tr><td>"+label(row.m)+"</td>"+["p","c","py","cy","g","s"].map(k=>
        "<td>"+format[k](row[k])+"</td>").join("")+"</tr>").join("");
  }
  buttons.forEach(b=>b.onclick=()=>range(Number(b.dataset.years)));
  range(Number(document.querySelector('[data-years][aria-pressed=true]').dataset.years));
  let width=$("prices").clientWidth;
  new ResizeObserver(()=>{
    if(width!==$("prices").clientWidth){width=$("prices").clientWidth;paint();}
  }).observe($("prices"));
}

async function load() {
  const local="power-data.json";
  // Actions 봇의 데이터 커밋으로 Pages가 재배포되지 않아도 최신 월을 보여 준다.
  const sources=location.hostname==="musicinsun.github.io"
    ? ["https://raw.githubusercontent.com/musicinsun/consensus-note/main/power-data.json",local] : [local];
  for(const url of sources) {
    try {
      const response=await fetch(url,{cache:"no-cache",signal:AbortSignal.timeout(6500)});
      if(!response.ok) continue;
      const data=await response.json();
      for(const series of ["ppi","copper","stockYoY"]) {
        const entries=Object.entries(data[series]);
        if(!entries.length || !entries.every(([k,v])=>/^20\d\d-(0[1-9]|1[0-2])$|^1999-(0[1-9]|1[0-2])$/.test(k) && Number.isFinite(v)))
          throw Error("월별 데이터 형식 오류");
      }
      display(data);
      if(sources.length>1 && url===local) $("status").textContent+=" · 배포본 기준";
      return;
    } catch(error) {console.warn("전력기기 데이터 확인 실패",error);}
  }
  $("dashboard").hidden=true;
  $("status").textContent="월별 통계를 불러오지 못했어요. 잠시 후 새로고침해 주세요.";
}
const nav=document.querySelector(".side");
if(innerWidth<=860) nav.scrollLeft=nav.scrollWidth;
load();
