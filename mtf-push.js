/* Pushmeldingen aan- en uitzetten op dit apparaat. Gedeeld door het beheer (admin-push.js) en het bezorgportaal.
   Praat met de serverfunctie mtf-push; de meldingen zelf komen binnen via sw.js.
   Op iPhone en iPad werken pushmeldingen alleen als de pagina als app op het beginscherm staat (iOS 16.4 of nieuwer).
   Gebruik: MTFPush.mount(element,{token:async()=>toegangscode,pad:'admin'|'bezorger',standaard:['rit']}) */
(()=>{
 const API=SITE_CONFIG.supabaseUrl+'/functions/v1/mtf-push';
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const alsApp=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 const isIOS=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 const kan=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
 const sleutelBytes=s=>{const t=s.replace(/-/g,'+').replace(/_/g,'/'),b=atob(t+'='.repeat((4-t.length%4)%4));return Uint8Array.from(b,c=>c.charCodeAt(0));};

 const style=document.createElement('style');
 style.textContent=`
 .pm{--pm-vlak:var(--fs-vlak,var(--creme,#fff));--pm-tekst:var(--fs-tekst,var(--inkt,#262222));--pm-lijn:var(--fs-lijn,var(--lijn,#ddd));--pm-zacht:var(--fs-zacht,var(--zacht,#6b6262));--pm-accent:var(--fs-lavendel,var(--rood,#9d0e0d));color:var(--pm-tekst);font-size:15px;line-height:1.5;max-width:640px}
 .pm *{box-sizing:border-box}
 .pm-kaart{background:var(--pm-vlak);border:1px solid var(--pm-lijn);border-radius:16px;padding:18px 20px;margin:0 0 14px}
 .pm-kaart h3{margin:0 0 4px;font-size:17px;color:var(--pm-tekst)}
 .pm-zacht{color:var(--pm-zacht);font-size:14px;margin:0}
 .pm-rij{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:13px 0;border-top:1px solid var(--pm-lijn);margin:0;font-weight:400;cursor:pointer}
 .pm-rij:first-of-type{border-top:0}
 .pm-rij span{min-width:0;display:block}
 .pm-rij strong{display:block;font-weight:700;font-size:15px}
 .pm-rij small{display:block;color:var(--pm-zacht);font-size:13px}
 body .pm.pm.pm input[type=checkbox]{appearance:none!important;-webkit-appearance:none!important;flex:none;width:50px!important;height:30px!important;min-height:0!important;margin:0!important;padding:0!important;border-radius:999px!important;border:0!important;box-shadow:none!important;background:#8a8794!important;position:relative;cursor:pointer;transition:background .15s}
 body .pm.pm.pm input[type=checkbox]::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:transform .15s}
 body .pm.pm.pm input[type=checkbox]:checked{background:#22a559!important}
 body .pm.pm.pm input[type=checkbox]:checked::after{transform:translateX(20px)}
 body .pm.pm.pm input[type=checkbox]:disabled{opacity:.5;cursor:default}
 .pm-hoofd{padding:0;border:0}
 .pm-hoofd strong{font-size:17px}
 .pm-knoppen{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
 .pm-knop{border:1px solid var(--pm-accent);background:none;color:var(--pm-accent);border-radius:12px;padding:11px 16px;min-height:46px;font:700 15px inherit;font-family:inherit;cursor:pointer;width:auto}
 .pm-knop.vol{background:var(--pm-accent);color:var(--pm-vlak)}
 .pm-knop:disabled{opacity:.55;cursor:default}
 .pm-stappen{margin:10px 0 0;padding-left:20px}
 .pm-stappen li{margin:6px 0}
 .pm-fout{color:#e5484d;font-size:14px;margin:10px 0 0;min-height:1em}
 .pm-goed{color:#22a559}`;
 document.head.append(style);

 async function mount(el,opties){
  const pad=opties.pad==='bezorger'?'bezorger':'admin';
  const staat={laden:true,fout:'',info:null,abo:null,bezig:false,melding:''};
  let reg=null;
  el.classList.add('pm');

  async function roep(actie,extra={}){
   const t=await opties.token();
   if(!t)throw Error('Log in met je persoonlijke account om meldingen in te stellen.');
   let r;
   try{r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json',apikey:SITE_CONFIG.publishableKey,Authorization:'Bearer '+t},body:JSON.stringify({actie,...extra})});}
   catch{throw Error('Geen verbinding met de server. Probeer het zo opnieuw.');}
   const d=await r.json().catch(()=>({}));
   if(!r.ok||d.fout)throw Error(d.fout||(r.status===404?'Pushmeldingen zijn nog niet geactiveerd op de server.':'Er ging iets mis. Probeer het opnieuw.'));
   return d;
  }

  function teken(){
   if(staat.laden){el.innerHTML='<div class="pm-kaart"><p class="pm-zacht">Laden…</p></div>';return;}
   if(!kan()){
    /* iPhone/iPad in Safari: eerst als app op het beginscherm zetten. */
    if(isIOS()&&!alsApp()){el.innerHTML=`<div class="pm-kaart"><h3>Zet de app eerst op je beginscherm</h3><p class="pm-zacht">Op iPhone en iPad werken pushmeldingen alleen in de app op je beginscherm.</p><ol class="pm-stappen"><li>Open deze pagina in <strong>Safari</strong>.</li><li>Tik onderin op <strong>Deel</strong> (het vierkantje met de pijl omhoog).</li><li>Kies <strong>Zet op beginscherm</strong> en tik op Voeg toe.</li><li>Open de app vanaf je beginscherm, log in en zet hier de meldingen aan.</li></ol><p class="pm-zacht" style="margin-top:10px">Stond er al een snelkoppeling op je beginscherm? Verwijder die en voeg hem opnieuw toe.</p></div>`;return;}
    el.innerHTML=`<div class="pm-kaart"><h3>Pushmeldingen werken hier niet</h3><p class="pm-zacht">${isIOS()?'Werk je iPhone of iPad bij naar iOS 16.4 of nieuwer om pushmeldingen te gebruiken.':'Deze browser ondersteunt geen pushmeldingen. Gebruik Safari (iPhone), Chrome, Edge of Firefox.'}</p></div>`;return;
   }
   if(staat.fout&&!staat.info){el.innerHTML=`<div class="pm-kaart"><p class="pm-fout">${esc(staat.fout)}</p><div class="pm-knoppen"><button type="button" class="pm-knop" data-pm="opnieuw">Opnieuw proberen</button></div></div>`;el.querySelector('[data-pm=opnieuw]').onclick=laad;return;}
   const geweigerd=Notification.permission==='denied',aan=!!(staat.abo&&staat.info?.aan);
   const soorten=staat.info?.soorten||[],prefs=staat.info?.prefs||{};
   el.innerHTML=`<div class="pm-kaart"><label class="pm-rij pm-hoofd"><span><strong>Pushmeldingen op dit apparaat</strong><small>${aan?'<span class="pm-goed">Staan aan.</span> Je krijgt een melding, ook als de app dicht is.':geweigerd?'Geblokkeerd in de instellingen van dit apparaat.':'Staan uit.'}</small></span><input type="checkbox" data-pm="hoofd" ${aan?'checked':''} ${staat.bezig||geweigerd?'disabled':''} aria-label="Pushmeldingen op dit apparaat"></label>
   ${geweigerd?`<p class="pm-zacht" style="margin-top:10px">Meldingen zijn op dit apparaat geblokkeerd. ${isIOS()?'Ga naar Instellingen, Meldingen, kies deze app en zet "Sta meldingen toe" aan.':'Sta meldingen voor deze website toe via het slotje in de adresbalk.'} Kom daarna hier terug.</p>`:''}
   <p class="pm-fout" role="alert">${esc(staat.fout)}</p>${staat.melding?`<p class="pm-zacht pm-goed" role="status">${esc(staat.melding)}</p>`:''}
   ${aan?'<div class="pm-knoppen"><button type="button" class="pm-knop" data-pm="test">Stuur een testmelding</button></div>':''}</div>
   ${aan&&soorten.length?`<div class="pm-kaart"><h3>Waarvoor wil je een melding?</h3><p class="pm-zacht" style="margin-bottom:6px">Deze keuze geldt voor dit apparaat.</p>${soorten.map(s=>`<label class="pm-rij"><span><strong>${esc(s.naam)}</strong><small>${esc(s.uitleg)}</small></span><input type="checkbox" data-soort="${esc(s.id)}" ${prefs[s.id]?'checked':''} ${staat.bezig?'disabled':''}></label>`).join('')}</div>`:''}`;
   const hoofd=el.querySelector('[data-pm=hoofd]');
   if(hoofd)hoofd.onchange=()=>hoofd.checked?zetAan():zetUit();
   const test=el.querySelector('[data-pm=test]');
   if(test)test.onclick=()=>doe(async()=>{await roep('test',{endpoint:staat.abo.endpoint,pad});staat.melding='Testmelding verstuurd. Hij komt binnen een paar seconden binnen.';});
   el.querySelectorAll('[data-soort]').forEach(c=>c.onchange=()=>doe(async()=>{
    const nieuw=Object.fromEntries([...el.querySelectorAll('[data-soort]')].map(x=>[x.dataset.soort,x.checked]));
    staat.info.prefs=(await roep('voorkeuren',{endpoint:staat.abo.endpoint,prefs:nieuw})).prefs;
   }));
  }

  async function doe(fn){
   if(staat.bezig)return;
   staat.bezig=true;staat.fout='';staat.melding='';
   try{await fn();}catch(e){staat.fout=e.message||'Er ging iets mis.';}
   staat.bezig=false;teken();
  }

  function zetAan(){
   /* De vraag om toestemming moet direct op de tik volgen (eis van iOS), dus eerst vragen en dan pas de rest. */
   const vraag=Notification.requestPermission();
   doe(async()=>{
    const toestemming=await vraag;
    if(toestemming!=='granted')throw Error(toestemming==='denied'?'Je hebt meldingen geweigerd. Sta ze toe in de instellingen van je apparaat en probeer het opnieuw.':'Je hebt nog geen toestemming gegeven voor meldingen.');
    if(!reg)reg=await registreer();
    const sleutel=sleutelBytes(staat.info.sleutel);
    let abo=await reg.pushManager.getSubscription();
    /* Aanmelding met een oude sleutel: opnieuw aanmelden. */
    if(abo){const oud=abo.options?.applicationServerKey?new Uint8Array(abo.options.applicationServerKey):null;if(oud&&(oud.length!==sleutel.length||oud.some((b,i)=>b!==sleutel[i]))){await abo.unsubscribe();abo=null;}}
    if(!abo)abo=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:sleutel});
    const standaard=Array.isArray(opties.standaard)?Object.fromEntries(staat.info.soorten.map(s=>[s.id,opties.standaard.includes(s.id)])):null;
    const d=await roep('aanmelden',{abonnement:abo.toJSON(),apparaat:navigator.userAgent,...(standaard?{prefs:standaard}:{})});
    staat.abo=abo;staat.info={...staat.info,aan:true,prefs:d.prefs};
    staat.melding='Meldingen staan aan op dit apparaat.';
   });
  }
  function zetUit(){
   doe(async()=>{
    const abo=staat.abo||(reg&&await reg.pushManager.getSubscription());
    if(abo){await roep('afmelden',{endpoint:abo.endpoint});await abo.unsubscribe().catch(()=>{});}
    staat.abo=null;staat.info={...staat.info,aan:false,prefs:null};
   });
  }

  async function registreer(){
   const r=await navigator.serviceWorker.register('sw.js');
   await navigator.serviceWorker.ready;
   return r;
  }

  async function laad(){
   staat.laden=true;staat.fout='';teken();
   try{
    if(kan()){
     reg=await registreer();
     staat.abo=Notification.permission==='granted'?await reg.pushManager.getSubscription():null;
     staat.info=await roep('status',staat.abo?{endpoint:staat.abo.endpoint}:{});
    }
   }catch(e){staat.fout=e.message||'Er ging iets mis.';}
   staat.laden=false;teken();
  }
  await laad();
  return {herlaad:laad,aan:()=>!!(staat.abo&&staat.info?.aan)};
 }

 window.MTFPush={mount,kan,isIOS,alsApp};
})();
