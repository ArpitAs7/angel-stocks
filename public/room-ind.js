let ind={sma:'',ema:'',bb:false,vwap:false,rsi:false,macd:false,zones:false};
try{Object.assign(ind,JSON.parse(localStorage.roomInd||'{}'))}catch{}
const periods=s=>String(s).split(',').map(Number).filter(n=>n>1&&n<=500).slice(0,4);
const sma=(a,n)=>a.map((_,i)=>i<n-1?null:a.slice(i-n+1,i+1).reduce((x,y)=>x+y)/n);
const ema=(a,n)=>{let e=a[0];return a.map(v=>e+=(v-e)*2/(n+1))};
function rsi(c,n=14){let u=0,d=0;return c.map((v,i)=>{if(!i)return null;const x=v-c[i-1],k=Math.min(i,n);u+=(Math.max(x,0)-u)/k;d+=(Math.max(-x,0)-d)/k;return i<n?null:100-100/(1+u/(d||1e-9))})}
function vwap(b){let day,pv,v;return b.map(x=>{if(x.d.slice(0,10)!==day){day=x.d.slice(0,10);pv=v=0}pv+=(x.h+x.l+x.c)/3*x.v;v+=x.v;return v?pv/v:null})}
function series(vals,y,color,step){ctx.strokeStyle=color;ctx.lineWidth=1.3;ctx.beginPath();let on=false;for(let i=Math.max(0,Math.floor(view.start));i<Math.min(vals.length,view.start+view.count);i++){if(vals[i]==null){on=false;continue}const x=(i-view.start+.5)*step;on?ctx.lineTo(x,y(vals[i])):ctx.moveTo(x,y(vals[i]));on=true}ctx.stroke()}
function overlays(step){const c=bars.map(b=>b.c),colors=['#f5b301','#3b9eff','#c77dff','#ff8a65'];let row=14;
 if(ind.zones){const from=Math.max(0,bars.length-250),used=bars.slice(from).map(b=>({open:b.o,high:b.h,low:b.l,close:b.c}));
  LevelZones.draw(ctx,LevelZones.calc(used),{x:i=>(i+from-view.start+.5)*step,y:Y,width:G.w});row=27}
 const put=(v,col,name)=>{series(v,Y,col,step);if(name){label(name,6,row,col);row+=13}};
 periods(ind.sma).forEach((n,i)=>put(sma(c,n),colors[i],'SMA '+n));
 periods(ind.ema).forEach((n,i)=>put(ema(c,n),colors[3-i],'EMA '+n));
 if(ind.vwap&&state.room.tf!=='1d')put(vwap(bars),'#00bcd4','VWAP');
 if(ind.bb){const m=sma(c,20),dev=m.map((a,i)=>a==null?null:2*Math.sqrt(c.slice(i-19,i+1).reduce((s,v)=>s+(v-a)**2,0)/20));put(m,'#8899aa','BB 20,2');for(const k of[1,-1])put(m.map((a,i)=>a==null?null:a+k*dev[i]),'#8899aa')}}
function panes(top,h,w,step){const c=bars.map(b=>b.c),from=Math.max(0,Math.floor(view.start)),to=Math.min(bars.length,Math.ceil(view.start+view.count));
 for(const kind of['rsi','macd'].filter(k=>ind[k])){ctx.strokeStyle=T.grid;path([[0,top],[w,top]]);
  if(kind==='rsi'){const y=v=>top+h-v/100*h;for(const l of[30,70]){path([[0,y(l)],[w,y(l)]]);label(l,w-18,y(l)-2,'#8899aa')}series(rsi(c),y,'#c77dff',step);label('RSI 14',6,top+12,'#c77dff')}
  else{const f=ema(c,12),s=ema(c,26),m=f.map((v,i)=>v-s[i]),sig=ema(m,9),hi=Math.max(1e-9,...m.slice(from,to).map(Math.abs),...sig.slice(from,to).map(Math.abs)),y=v=>top+h/2-v/hi*(h/2-4);
   for(let i=from;i<to;i++){const d=m[i]-sig[i];ctx.fillStyle=d>=0?'#00C08788':'#F0445288';ctx.fillRect((i-view.start+.2)*step,Math.min(y(0),y(d)),step*.6,Math.abs(y(d)-y(0)))}
   series(m,y,'#3b9eff',step);series(sig,y,'#f5b301',step);label('MACD 12,26,9',6,top+12,'#3b9eff')}
  top+=h}}
const MON='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
function timeAxis(w,H,step){const every=Math.max(1,Math.ceil(80/step));let prev='';
 for(let i=Math.max(0,Math.ceil(view.start/every)*every);i<Math.min(bars.length,view.start+view.count);i+=every){const d=bars[i].d,mon=MON[+d.slice(5,7)-1],day=d.slice(8,10),x=(i-view.start+.5)*step;if(x>w-30)break;
  const daily=state.room.tf==='1d';label(daily?(d.slice(0,7)!==prev.slice(0,7)?mon+' '+d.slice(0,4):day+' '+mon):(d.slice(0,10)!==prev.slice(0,10)?day+' '+mon:d.slice(11,16)),x-14,H-4,T.fg);prev=d}}
function countdown(){const el=$('left');if(!state||!bars.length)return el.textContent='';
 const ist=new Date(Date.now()+198e5),m=ist.getUTCHours()*60+ist.getUTCMinutes()+ist.getUTCSeconds()/60,tf=state.room.tf;
 if(bars.at(-1).d.slice(0,10)!==ist.toISOString().slice(0,10)||m<555||m>=930)return el.textContent='Market closed';
 const end=tf==='1d'?930:Math.min(930,555+(Math.floor((m-555)/parseInt(tf))+1)*parseInt(tf)),s=Math.round((end-m)*60);
 el.textContent='⏱ '+(s>=3600?Math.floor(s/3600)+'h ':'')+Math.floor(s/60%60)+':'+String(s%60).padStart(2,'0')}
