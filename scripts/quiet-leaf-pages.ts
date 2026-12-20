// The Quiet Leaf tea shop pages the README screenshots are drawn from (used by render-canvas-entry.ts and render-panel-entry.ts).
// Self-contained: inline CSS, generic fonts, no network loads, with data-dc-id on the elements the sample comments point at.

const CSS = (extra: string) => `<style>
*{box-sizing:border-box}body{margin:0;background:#f3ede1;color:#2b2b26;font:16px/1.5 -apple-system,"Segoe UI",system-ui,sans-serif}
h1,h2,h3{font-family:Georgia,"Times New Roman",serif;font-weight:600;line-height:1.1;margin:0}
p{margin:0}a{color:inherit;text-decoration:none}
.nav{display:flex;align-items:center;justify-content:space-between;padding:22px 64px;font-size:15px}
.nav b{font:600 22px Georgia,serif}.nav span{display:flex;gap:28px}
.btn{display:inline-block;padding:12px 22px;border-radius:8px;background:#2f4a37;color:#f3ede1;font-weight:600;font-size:15px}
.btn.ghost{background:transparent;color:#2f4a37;border:1.5px solid #2f4a37}
.cup{width:100%;aspect-ratio:1;border-radius:50%;background:#9fbf9a;position:relative}
.cup i{position:absolute;left:24%;top:42%;width:52%;height:30%;background:#fbf8f1;border-radius:6px 6px 50% 50%}
.cup u{position:absolute;left:70%;top:48%;width:14%;height:14%;border:6px solid #fbf8f1;border-radius:50%}
.cup s{position:absolute;left:18%;top:70%;width:64%;height:5%;background:#2f4a37;border-radius:50%}
.card{background:#fbf8f1;border-radius:12px;padding:24px}
.band{background:#2f4a37;color:#f3ede1}
.price{font:600 36px Georgia,serif}
.plan{background:#fbf8f1;border-radius:14px;padding:28px}.plan.pick{background:#2f4a37;color:#f3ede1}
.plan.pick .btn{background:#f3ede1;color:#2f4a37}
.plan ul{margin:14px 0 22px;padding-left:18px;font-size:14px;color:inherit;opacity:.85}
foot{display:block;padding:28px 64px;font-size:13px;color:#6f6a5e}
${extra}</style>`;

const nav = `<div class="nav"><b>Quiet Leaf</b><span><a>Teas</a><a>Subscriptions</a><a>Journal</a></span><a class="btn">Cart (0)</a></div>`;
const cup = `<div class="cup"><i></i><u></u><s></s></div>`;
const teas = [["Morning Sencha", "Grassy and bright, for the first cup of the day.", "$14"], ["Roasted Oolong", "Toasted and round, a long amber finish.", "$18"], ["Evening Rooibos", "Honeyed and caffeine free, for winding down.", "$12"]];
const cards = teas.map(([name, line, price]) => `<div class="card"><h3 style="font-size:22px">${name}</h3><p style="margin:8px 0 16px;color:#6f6a5e;font-size:14px">${line}</p><b>${price}</b> <span style="font-size:13px;color:#6f6a5e">/ 50 g</span></div>`).join("");
const plans = (head: string) => `<h2 data-dc-id="heading" style="font-size:44px;text-align:center">${head}</h2>
<p style="text-align:center;margin:12px 0 36px;color:#6f6a5e">Fresh tea, posted monthly. Pause or cancel any time.</p>
<div class="grid3">${[["Sampler", "$14", ["Three 25 g tins", "One new tea each month"], ""], ["Ritual", "$26", ["Three 50 g tins", "Free shipping", "A tasting card"], "pick"], ["Keeper", "$48", ["Six 50 g tins", "Free shipping", "A tea set once a year"], ""]]
  .map(([n, p, items, cls]) => `<div class="plan ${cls}" data-dc-id="plan-${String(n).toLowerCase()}"><h3 style="font-size:24px">${n}</h3><div class="price">${p}<span style="font:14px sans-serif"> /month</span></div><ul>${(items as string[]).map((i) => `<li>${i}</li>`).join("")}</ul><a class="btn">Choose ${n}</a></div>`).join("")}</div>`;
const quote = `<p style="font:italic 22px/1.4 Georgia,serif;text-align:center;max-width:620px;margin:0 auto">“It’s the one tea my day feels unfinished without. The Honey Oolong has become our family ritual.”</p>`;

const hero = (title: string) => `<div class="hero"><div><h1 data-dc-id="heading">${title}</h1><p data-dc-id="lede" style="margin:18px 0 26px;color:#55524a;font-size:18px">Small-batch loose leaf teas, blended by hand and posted fresh to your door.</p><a class="btn" data-dc-id="cta">Shop the teas</a> <a class="btn ghost">Our story</a></div>${cup}</div>`;

export const desktop = `<!doctype html><html><head><meta charset="utf-8">${CSS(`.hero{display:grid;grid-template-columns:1.2fr .8fr;gap:64px;align-items:center;padding:56px 64px 72px}.hero h1{font-size:76px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}.sec{padding:0 64px 72px}.sec>h2{font-size:34px;margin-bottom:24px}
.story{padding:72px 64px;display:grid;grid-template-columns:1fr 1fr;gap:64px;align-items:center}.story h2{font-size:42px}.story p{opacity:.85;font-size:17px}.hill{height:220px;border-radius:14px;background:linear-gradient(160deg,#4a6b53,#2a4332)}`)}</head><body>${nav}${hero("Slow down.<br>The kettle is on.")}
<div class="sec"><h2>Three teas to begin with</h2><div class="grid3">${cards}</div></div>
<div class="band story"><div><h2>Tea, without the hurry</h2><p style="margin-top:16px">We buy straight from small gardens, roast and blend in our own kitchen, and pack every order the week it ships. No bags, no dust, nothing sitting on a shelf.</p></div><div class="hill"></div></div>
<div class="sec" style="padding-top:72px">${plans("Choose your ritual")}</div><div class="sec">${quote}</div><foot>© Quiet Leaf Tea Co. · Hand-blended in small batches</foot></body></html>`;

export const pricing = `<!doctype html><html><head><meta charset="utf-8">${CSS(`.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}.wrap{padding:24px 120px 72px}`)}</head><body>${nav}<div class="wrap" style="padding-top:40px">${plans("Choose your ritual")}</div><div class="wrap" style="padding-top:0">${quote}</div><foot>© Quiet Leaf Tea Co.</foot></body></html>`;

export const tablet = `<!doctype html><html><head><meta charset="utf-8">${CSS(`.nav{padding:18px 32px}.hero{padding:40px 32px 48px;display:grid;gap:32px}.hero h1{font-size:56px}.hero .cup{width:60%;margin:0 auto}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px}.sec{padding:0 32px 48px}.sec>h2{font-size:30px;margin-bottom:20px}.grid3{display:grid;gap:18px}.story{padding:48px 32px}.story h2{font-size:34px}foot{padding:24px 32px}`)}</head><body>${nav}${hero("Slow down.<br>The kettle is on.")}
<div class="sec"><h2>Three teas to begin with</h2><div class="grid2">${cards}</div></div>
<div class="band story"><h2>Tea, without the hurry</h2><p style="margin-top:14px;opacity:.85">We buy straight from small gardens, blend in our own kitchen and pack every order the week it ships.</p></div>
<div class="sec" style="padding-top:48px">${plans("Choose your ritual")}</div><div class="sec">${quote}</div><foot>© Quiet Leaf Tea Co.</foot></body></html>`;

export const mobile = `<!doctype html><html><head><meta charset="utf-8">${CSS(`.nav{padding:16px 20px}.nav span{display:none}.hero{padding:24px 20px 36px;display:grid;gap:24px}.hero h1{font-size:44px}.hero .cup{width:70%;margin:0 auto}
.sec{padding:0 20px 36px}.sec>h2{font-size:26px;margin-bottom:16px}.grid3{display:grid;gap:14px}.story{padding:36px 20px}.story h2{font-size:28px}foot{padding:20px}`)}</head><body>${nav}${hero("Slow down.<br>The kettle is on.")}
<div class="sec"><h2>Three teas to begin with</h2><div class="grid3">${cards}</div></div>
<div class="band story"><h2>Tea, without the hurry</h2><p style="margin-top:12px;opacity:.85">Small gardens, our own kitchen, packed the week it ships.</p></div>
<div class="sec" style="padding-top:36px">${plans("Choose your ritual")}</div><foot>© Quiet Leaf Tea Co.</foot></body></html>`;
