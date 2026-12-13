const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1080,height:1350},deviceScaleFactor:2});
for(let i=1;i<=7;i++){await p.goto('file://'+__dirname+'/html/s'+i+'.html');await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(300);
await p.screenshot({path:__dirname+'/png/s'+i+'.png'});}
await b.close();})();
