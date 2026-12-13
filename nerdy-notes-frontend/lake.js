// One deterministic print, drawn once at a fixed resolution. No animation loop.
(() => {
  const canvas = document.querySelector('canvas');
  let ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  let seed = 736;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function shape(points, color, width = 0) {
    ctx.beginPath();
    for (const [x,y] of points) ctx.lineTo(x,y);
    if (width) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
    }
  }
  function disc(x,y,r,color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x,y,r,0,Math.PI*2);
    ctx.fill();
  }
  const ink = '#193f36';
  disc(470,139,66,'#edc586');
  for(let i=0;i<90;i++){
    const x=random()*800, y=100+random()*120;
    shape([[x,y],[x+random()*110,y]],'#fffdf077',random()*2);
  }
  // Recursively split each skyline and break its slopes into smaller facets.
  function split(a,b,roughness) {
    if(b[0]-a[0]<3) return [a];
    const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2+(random()-.5)*roughness];
    return [...split(a,mid,roughness*.65),...split(mid,b,roughness*.65)];
  }
  function pine(x,y,h,color) {
    shape([[x,y],[x,y-h]],color,h*.019);
    for(let i=1;i<33;i++){
      const t=i/38, w=(.04+.16*t)*h*(.3+random()*.7)*(i%2?1:-1);
      const v=y-h+t*h;
      shape([[x,v-h*.06],[x+w,v+h*.11],[x+w*.4,v+h*.073],[x,v+h*.12]],color);
    }
  }
  function range(anchors,color,shade,trees=0) {
    const ridge=anchors.slice(1).flatMap((b,i)=>split(anchors[i],b,trees?12:38));
    ridge.push(anchors.at(-1));
    shape([...ridge,[820,329],[0,329]],color);
    for(let i=1;i<ridge.length;i++){
      const a=ridge[i-1], b=ridge[i];
      const depth=15+random()*(318-b[1]);
      const offset=depth*(.24+.39*Math.sin(b[0]/33)+random()*.44);
      if(!trees){
        const light=ridge[i+4]?.[1]<ridge[Math.max(0,i-4)][1];
        shape([a,[b[0]+3,b[1]+3],[b[0]-offset,b[1]+depth]],light?'#fffef4ad':shade);
        if(random()<.7) shape([a,[a[0]-offset,a[1]+depth]],shade,.45);
      } else pine(...a,trees*(.18+random()*.82),color);
    }
  }
  range([[0,234],[183,133],[249,182],[325,116],[378,160],[468,211],[556,136],[601,161],[730,87],[820,141]],'#d6ded5','#829e9888');
  range([[0,256],[173,214],[244,173],[282,188],[398,104],[418,126],[442,131],[513,198],[598,145],[675,182],[755,129],[820,175]],'#afc3b9','#54786f99');
  range([[0,217],[175,260],[289,240],[389,263],[475,239],[529,249],[629,201],[730,217],[820,165]],'#89a69a',null,10);
  range([[0,226],[186,242],[313,276],[411,299],[510,284],[623,264],[744,222],[820,212]],'#587f70',null,19);
  range([[0,235],[197,274],[310,306],[455,325],[580,301],[700,261],[820,245]],'#315d50',null,28);
  // Lake and broken reflections
  const water=ctx.createLinearGradient(0,328,0,474);
  water.addColorStop(0,'#dfe7d9');
  water.addColorStop(1,'#9cbdb1');
  ctx.fillStyle=water;
  ctx.fillRect(0,328,810,152);
  for(let i=0;i<1450;i++){
    const x=random()*800,y=328+random()*154;
    shape([[x,y],[x+random()*55,y]],Math.abs(x-450)<random()*88?'#fff4cfbb':random()<.52?'#fdfef4aa':'#37625445',.25+random()*1.15);
  }
  function bank(x,y,w,h,color) {
    shape([[x,y],[x+w,y-h*.44],[x+w,y+3]],color);
    for(let i=0;i<95;i++){
      const t=random();
      pine(x+w*t,y-h*.4*t,h*(.05+.8*t)*(.2+random()),color);
    }
  }
  bank(237,337,-240,83,'#416b5a');
  bank(559,344,262,141,'#224d40');
  bank(644,374,167,166,ink);
  bank(592,481,240,126,ink);
  pine(752,457,299,ink);
  pine(696,472,202,ink);
  // Paint moving details once into tightly cropped layers. The compositor
  // can then move them without redrawing the forest or lake on every frame.
  const scene = document.createElement('div');
  scene.className = 'scene';
  scene.setAttribute('aria-hidden', 'true');
  canvas.replaceWith(scene);
  scene.append(canvas);
  function layer(name, left, top, width, height) {
    const part = document.createElement('canvas');
    part.className = name;
    part.width = width * 2;
    part.height = height * 2;
    Object.assign(part.style, {
      left: left / 8 + '%', top: top / 4.8 + '%',
      width: width / 8 + '%', height: height / 4.8 + '%'
    });
    const context = part.getContext('2d');
    if (!context) return;
    scene.append(part);
    ctx = context;
    ctx.scale(2, 2);
    ctx.translate(-left, -top);
  }
  layer('shikara', 350, 350, 170, 72);
  // Shikara and oarsman
  shape([[364,389],[386,394],[475,393],[508,384],[481,400],[390,400]],ink);
  shape([[380,392],[482,392],[502,386],[477,395],[389,395]],'#cb8641');
  for(const x of [404,420,455,470]) shape([[x,392],[x-1,373]],ink,2);
  shape([[397,375],[409,365],[460,365],[477,375]],ink);
  shape([[399,373],[410,366],[456,366],[466,373]],'#d99b49');
  disc(391,379,3.7,ink);
  shape([[386,393],[389,382],[394,383],[398,393]],ink);
  shape([[391,385],[406,401]],ink,1.6);
  for(let i=0;i<46;i++){
    const x=382+random()*97,y=402+random()*12;
    shape([[x,y],[x+random()*20,y]],'#204c4077',1);
  }
  layer('birds', 220, 40, 385, 80);
  for(const [x,y,s] of [[244,98,10],[270,78,8],[287,106,6],[312,87,5],[566,68,6],[585,57,4]]){
    shape([[x-s,y-3],[x-3,y-2],[x,y],[x+s*.45,y-5],[x+s,y-6]],ink,1.5);
  }
  // Suspend ambient motion below the fold and in background tabs.
  let visible = true;
  const sync = () => scene.classList.toggle('paused', !visible || document.hidden);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }).observe(scene);
  }
  document.addEventListener('visibilitychange', sync);
})();