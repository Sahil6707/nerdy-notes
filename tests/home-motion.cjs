// Preview-only browser smoke test. Run from nerdy-notes-frontend with
// playwright-core 1.51.1 and @sparticuz/chromium 133.0.0 available on Linux.
// Block external requests so the checks never read or write live account data.
const c=require('@sparticuz/chromium'),assert=require('node:assert');
(async()=>{
  const b=await require('playwright-core').chromium.launch({executablePath:await c.executablePath(),args:c.args});
  try{
    const p=await b.newPage();
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('https://**',r=>r.abort());
    p.setDefaultTimeout(3000);
    for(const width of [1440,768,390,320]){
      await p.setViewportSize({width,height:850});
      await p.emulateMedia({reducedMotion:width===320?'reduce':'no-preference'});
      await p.goto('file://'+process.cwd()+'/index.html');
      assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth));
      assert.equal(await p.locator('.scene canvas').count(),3);
      const motion=await p.evaluate(()=>document.getAnimations().map(a=>a.animationName));
      assert.equal(motion.includes('glide'),width!==320);
      await p.fill('input','physics');
      assert.equal(await p.locator('.subject:visible').count(),1);
      await p.click('form button');
      for(const n of [2,3,1]){
        await p.click('button[data-year="'+n+'"]');
        assert.equal(await p.locator('.subject:visible').count(),n===1?11:0);
      }
      await p.click('#themeToggle');
      await p.click('#account');
      await p.click('.guest');
      assert(!await p.locator('dialog').evaluate(d=>d.open));
      if(width<960){await p.click('#toggle');await p.click('nav a[href="#about"]')}
      await p.evaluate(()=>document.querySelector('#about').scrollIntoView({behavior:'instant'}));
      await p.waitForTimeout(1450);
      assert.equal(await p.textContent('#total'),'11');
      assert.equal(await p.textContent('#resources'),'3');
      await p.evaluate(()=>scrollTo({top:document.body.scrollHeight,behavior:'instant'}));
      await p.waitForTimeout(300);
      assert.equal(await p.locator('#premium-up.arrived').count(),width===320?0:1);
      assert.deepEqual(errors,[]);
      console.log('Motion QA passed',width);
    }
  }finally{await b.close()}
})()