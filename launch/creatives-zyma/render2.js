const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1080,height:1350},deviceScaleFactor:2});
for(const t of ['svitla','temna'])for(let i=1;i<=7;i++){await p.goto(`file://${__dirname}/html_${t}/s${i}.html`);await p.evaluate(()=>document.fonts.ready);
await p.screenshot({path:`${__dirname}/png_${t}_${i}.png`});}
await b.close();})();
