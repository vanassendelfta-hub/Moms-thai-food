/* Meldingen in het beheer: pushmeldingen op dit apparaat aan- en uitzetten en kiezen waarvoor.
   Het instelscherm zelf staat in mtf-push.js (gedeeld met het bezorgportaal); alleen voor persoonlijke accounts. */
(()=>{
 if(!window.MTFPush)return;
 viewNames.pushPanel='Meldingen';
 const style=document.createElement('style');
 style.textContent=`
 #pushTip{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:0 0 16px;padding:14px 18px;border-radius:14px;border:1px solid var(--fs-lijn-sterk,#d3a85388);background:var(--fs-vlak,#161b2d);color:var(--fs-tekst,#f6f2ec)}
 #pushTip p{margin:0;flex:1;min-width:200px;font-size:14px}
 #pushTip div{display:flex;gap:8px}`;
 document.head.append(style);

 const nav=document.createElement('button');nav.type='button';nav.dataset.tab='pushPanel';nav.hidden=true;nav.textContent='Meldingen';
 (document.querySelector('[data-tab="usersPanel"]')||document.querySelector('[data-tab="overviewPanel"]'))?.after(nav);
 const sec=document.createElement('section');sec.id='pushPanel';sec.hidden=true;
 sec.innerHTML='<div class="admin-title"><div><h1>Meldingen</h1><p class="hint">Krijg een pushmelding op je telefoon bij nieuwe bestellingen en andere belangrijke gebeurtenissen.</p></div></div><div id="pushMount"></div>';
 document.querySelector('#dashboard').append(sec);

 const persoonlijk=()=>!!(currentActor&&!currentActor.legacy&&typeof freshAccess==='function'&&authSession);
 let scherm=null,bezig=null;
 async function toon(){
  if(scherm)return scherm.herlaad();
  if(!bezig)bezig=MTFPush.mount(sec.querySelector('#pushMount'),{token:()=>freshAccess(),pad:'admin'}).then(s=>scherm=s).finally(()=>bezig=null);
  return bezig;
 }
 nav.addEventListener('click',()=>{panel('pushPanel');tip.hidden=true;toon();});

 /* Eenmalige tip op het overzicht zolang de meldingen op dit apparaat nog niet aan staan. */
 const tip=document.createElement('div');tip.id='pushTip';tip.hidden=true;
 tip.innerHTML='<p><strong>Pushmeldingen</strong><br>Krijg direct een melding op dit apparaat bij een nieuwe bestelling.</p><div><button type="button" class="btn-red" data-tip="open">Instellen</button><button type="button" class="secondary-button" data-tip="weg">Niet nu</button></div>';
 document.querySelector('#overviewPanel')?.prepend(tip);
 tip.querySelector('[data-tip=open]').onclick=()=>nav.click();
 tip.querySelector('[data-tip=weg]').onclick=()=>{tip.hidden=true;try{localStorage.setItem('mtf_push_tip','weg');}catch{}};
 async function regelTip(){
  let weg=false;try{weg=localStorage.getItem('mtf_push_tip')==='weg';}catch{}
  if(weg||!persoonlijk()){tip.hidden=true;return;}
  /* Alleen tonen waar het zin heeft: iPhone/iPad (ook nog niet als app) of een browser die push kan en nog geen aanmelding heeft. */
  let aan=false;
  try{if(MTFPush.kan()&&Notification.permission==='granted'){const r=await navigator.serviceWorker.getRegistration();aan=!!(r&&await r.pushManager.getSubscription());}}catch{}
  tip.hidden=aan||!(MTFPush.kan()||MTFPush.isIOS());
 }

 const basisRechten=applyRights;applyRights=function(){basisRechten();nav.hidden=!persoonlijk();regelTip();};
 if(currentActor)applyRights();
})();
