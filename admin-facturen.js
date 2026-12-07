/* Facturen in het beheer: factuur maken, betaalvoorwaarden kiezen (aanbetaling + restant), versturen en de betaalstatus volgen.
   De klant krijgt een link naar de factuurpagina (factuur.html) en betaalt daar per termijn met iDEAL.
   Praat met de serverfunctie mtf-facturen; voor de eigenaar en accounts met het recht Financiën. */
(()=>{
 const API=SITE_CONFIG.supabaseUrl+'/functions/v1/mtf-facturen';
 const staat={facturen:[],instellingen:null,online:{actief:false,test:false},filter:'alle',geladen:false};
 viewNames.facturenPanel='Facturen';
 const VOORWAARDEN=[['100','Volledig bedrag in één keer'],['50','Aanbetaling 50%, restant later'],['40','Aanbetaling 40%, restant later'],['30','Aanbetaling 30%, restant later'],['25','Aanbetaling 25%, restant later'],['anders','Ander percentage…']];

 const style=document.createElement('style');
 style.textContent=`
 #facturenPanel .fac-notice{padding:16px 18px;border-radius:14px;border:1px dashed var(--fs-lijn-sterk,#d3a85388);color:var(--fs-zacht,#b2bbd0);line-height:1.55;margin:0 0 16px;display:flex;gap:12px 18px;align-items:center;justify-content:space-between;flex-wrap:wrap}
 #facturenPanel .fac-notice strong{color:var(--fs-tekst,#f6f2ec);display:block}
 #facturenPanel .fac-list{display:grid;gap:12px}
 #facturenPanel .fac-card{padding:18px 20px;border-radius:16px;border:1px solid var(--fs-lijn,#d3a85355);background:var(--fs-vlak,#161b2d);color:var(--fs-tekst,#f6f2ec)}
 #facturenPanel .fac-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
 #facturenPanel .fac-head h3{margin:0 0 4px;font-size:18px;overflow-wrap:anywhere}
 #facturenPanel .fac-sub{font-size:13px;color:var(--fs-zacht,#b2bbd0);overflow-wrap:anywhere}
 #facturenPanel .fac-terms{margin:14px 0 0;border-top:1px solid var(--fs-lijn,#d3a85355)}
 #facturenPanel .fac-term{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap;padding:11px 0;border-bottom:1px solid var(--fs-lijn,#d3a85355)}
 #facturenPanel .fac-term>div:first-child{min-width:0;flex:1 1 180px}
 #facturenPanel .fac-term b{display:block;font-weight:600}
 #facturenPanel .fac-term small{color:var(--fs-zacht,#b2bbd0);font-size:12.5px}
 #facturenPanel .fac-term .fac-right{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end}
 #facturenPanel .fac-term .fac-amount{font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap}
 #facturenPanel .fac-mini{background:none;border:0;padding:4px 0;color:var(--fs-lavendel,#ffcf74);font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
 #facturenPanel .fac-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:14px}
 #facturenPanel .fac-total{font-size:14px;color:var(--fs-zacht,#b2bbd0)}
 #facturenPanel .fac-total strong{color:var(--fs-tekst,#f6f2ec);font-size:17px;font-variant-numeric:tabular-nums}
 #facturenPanel .fac-actions{display:flex;gap:8px;flex-wrap:wrap}
 #facturenPanel .fac-actions button,#facturenPanel .fac-actions a{font-size:13px}
 #facturenPanel .pill.late{background:#4a1f24;color:#ffb4b4}
 #facturenPanel .pill.part{background:#1d3350;color:#b9d6ff}
 .fac-dialog{width:min(780px,calc(100vw - 16px));max-height:calc(100dvh - 24px);overflow:auto;padding:22px}
 .fac-dialog h2{margin:0 0 4px}
 .fac-dialog h3{margin:22px 0 8px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--fs-lavendel,#ffcf74)}
 .fac-dialog label{display:block;margin:10px 0 0;font-size:13px}
 .fac-dialog input,.fac-dialog select,.fac-dialog textarea{width:100%;margin-top:5px;font:inherit;font-size:16px;padding:10px 12px;min-height:44px}
 .fac-dialog textarea{min-height:84px;resize:vertical;line-height:1.5}
 .fac-dialog .fac-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}
 .fac-dialog .fac-grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:0 14px}
 .fac-dialog .fac-line{display:grid;grid-template-columns:minmax(0,1fr) 78px 112px 84px 44px;gap:8px;align-items:start;padding:10px 0;border-bottom:1px solid var(--fs-lijn,#d3a85355)}
 .fac-dialog .fac-line input,.fac-dialog .fac-line select{margin-top:0}
 .fac-dialog .fac-line .fac-desc{display:grid;gap:6px}
 .fac-dialog .fac-line .fac-desc input:last-child{font-size:14px;min-height:38px;padding:7px 12px;opacity:.9}
 .fac-dialog .fac-line span{display:none;font-size:11.5px;color:var(--fs-zacht,#b2bbd0);margin-bottom:3px}
 .fac-dialog .fac-line-head{display:grid;grid-template-columns:minmax(0,1fr) 78px 112px 84px 44px;gap:8px;font-size:11.5px;color:var(--fs-zacht,#b2bbd0);padding:0 0 4px}
 .fac-dialog .fac-del{min-height:44px;border-radius:12px;border:1px solid var(--fs-lijn-sterk,#d3a85388);background:none;color:var(--fs-rood,#F87171);font-size:18px;cursor:pointer}
 .fac-dialog .fac-sum{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:12px;flex-wrap:wrap}
 .fac-dialog .fac-sum strong{font-size:20px;font-variant-numeric:tabular-nums}
 .fac-dialog .fac-preview{margin:12px 0 0;padding:12px 14px;border-radius:12px;background:rgba(196,181,253,.08);font-size:14px;line-height:1.7}
 .fac-dialog .fac-preview div{display:flex;justify-content:space-between;gap:12px}
 .fac-dialog .fac-preview b{font-variant-numeric:tabular-nums;white-space:nowrap}
 .fac-dialog .fac-check{display:flex;gap:10px;align-items:flex-start;line-height:1.45}
 .fac-dialog .fac-check input{width:20px;min-height:20px;height:20px;margin:2px 0 0;flex:none}
 .fac-dialog .hint{font-size:13px;line-height:1.5}
 .fac-dialog .fac-error{color:var(--fs-rood,#F87171);min-height:1em;margin:12px 0 0}
 body.admin-app .edit-modal.fac-dialog .actions,body.admin-app.fs .edit-modal.fac-dialog .actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;margin-top:16px;border:0!important;background:none!important;position:static!important;padding:0!important}
 @media(max-width:640px){
  .fac-dialog{padding:16px}
  .fac-dialog .fac-grid,.fac-dialog .fac-grid3{grid-template-columns:1fr}
  .fac-dialog .fac-line-head{display:none}
  .fac-dialog .fac-line{grid-template-columns:1fr 1.3fr 1fr 44px;align-items:end}
  .fac-dialog .fac-line .fac-desc{grid-column:1/-1}
  .fac-dialog .fac-line span{display:block}
  #facturenPanel .fac-card{padding:15px}
  #facturenPanel .fac-term .fac-right{width:100%;justify-content:flex-start}
  #facturenPanel .fac-term .fac-mini{order:3;width:100%;text-align:left}
  #facturenPanel .fac-actions{width:100%}
  #facturenPanel .fac-actions button,#facturenPanel .fac-actions a{flex:1 1 auto;text-align:center}
 }`;
 document.head.append(style);

 /* Menuknop (onder Financiën) en het onderdeel zelf */
 const nav=document.createElement('button');nav.type='button';nav.dataset.tab='facturenPanel';nav.hidden=true;
 nav.innerHTML='Facturen <span id="navFactuurCount" class="nav-count" hidden></span>';
 (document.querySelector('[data-tab="financePanel"]')||document.querySelector('[data-tab="overviewPanel"]'))?.after(nav);
 const sec=document.createElement('section');sec.id='facturenPanel';sec.hidden=true;
 sec.innerHTML=`<div class="admin-title"><div><h1>Facturen</h1><p class="hint">Maak een factuur, kies de betaalvoorwaarden en stuur de klant een link om met iDEAL te betalen.</p></div><div class="toolbar-actions"><button class="secondary-button" type="button" id="facSettings">Bedrijfsgegevens</button><button class="btn-red" type="button" id="facNew">＋ Nieuwe factuur</button></div></div>
 <div id="facNotice"></div>
 <div class="dashstats" id="facStats"></div>
 <div class="segmented" id="facFilter" role="group" aria-label="Filter"><button type="button" data-f="alle" class="active">Alle</button><button type="button" data-f="concept">Concepten</button><button type="button" data-f="open">Openstaand</button><button type="button" data-f="betaald">Betaald</button></div>
 <p class="result-meta" id="facCount" role="status"></p>
 <div class="fac-list" id="facList"><p class="hint">Facturen worden opgehaald…</p></div>`;
 document.querySelector('#dashboard').append(sec);
 const maakDialog=(id,html)=>{const d=document.createElement('dialog');d.id=id;d.className='edit-modal fac-dialog';d.innerHTML=html;document.body.append(d);return d;};
 const dlg=maakDialog('facDialog','<form id="facForm" novalidate></form>');
 const dlgSet=maakDialog('facSetDialog','<form id="facSetForm" novalidate></form>');
 const dlgSend=maakDialog('facSendDialog','<form id="facSendForm" novalidate></form>');

 const q=s=>sec.querySelector(s);
 const mag=()=>!!(currentActor&&!currentActor.legacy&&can('finance'));
 const vandaag=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam'}).format(new Date());
 const dag=d=>d?new Date(String(d).slice(0,10)+'T12:00:00').toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'}):'';
 const rond=n=>Math.round((Number(n)+Number.EPSILON)*100)/100;
 const getal=v=>Number(String(v??'').replace(/\s/g,'').replace(',','.'));
 const pagina=f=>SITE_CONFIG.environment==='live'?f.link:'factuur?t='+f.token;
 const klant=f=>[f.klant_bedrijf,f.klant_naam].filter(Boolean).join(' · ')||'(geen naam)';

 async function roep(body){
  try{
   const access=typeof freshAccess==='function'?await freshAccess():null;
   if(!access)return {fout:'Log in met je persoonlijke account om facturen te gebruiken.'};
   const r=await MTF.fetch(API,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+access},body:JSON.stringify(body)});
   const d=await r.json().catch(()=>({}));
   if(!r.ok||d.fout)return {fout:d.fout||'Het verzoek is niet gelukt. Probeer het opnieuw.'};
   return d;
  }catch{return {fout:'Geen verbinding. Controleer je internet en probeer het opnieuw.'};}
 }
 function zet(f){const i=staat.facturen.findIndex(x=>x.id===f.id);if(i>=0)staat.facturen[i]=f;else staat.facturen.unshift(f);teken();}

 /* ---------- Lijst ---------- */
 function stand(f){
  if(f.status!=='open')return f.status;
  const open=f.termijnen.filter(t=>t.status==='open');
  if(open.some(t=>t.vervaldatum&&t.vervaldatum<vandaag()))return 'telaat';
  return open.length<f.termijnen.length?'deels':'open';
 }
 const LABEL={concept:['Concept','cancel'],open:['Openstaand',''],deels:['Deels betaald','part'],telaat:['Te laat','late'],betaald:['Betaald','done'],geannuleerd:['Geannuleerd','cancel']};
 function compleet(){const s=staat.instellingen;return !!(s&&s.bedrijfsnaam&&s.adres&&s.postcode_plaats&&s.kvk&&(s.kor||s.btw_nummer));}
 function teken(){
  const alle=staat.facturen,actief=alle.filter(f=>f.status==='open'||f.status==='betaald');
  const openBedrag=alle.filter(f=>f.status==='open').flatMap(f=>f.termijnen).filter(t=>t.status==='open').reduce((s,t)=>s+Number(t.bedrag),0);
  const betaald=actief.flatMap(f=>f.termijnen).filter(t=>t.status==='betaald').reduce((s,t)=>s+Number(t.bedrag),0);
  const telaat=alle.filter(f=>stand(f)==='telaat').length;
  q('#facStats').innerHTML=[[euro(openBedrag),'Nog te ontvangen'],[euro(betaald),'Ontvangen'],[telaat,'Te laat'],[alle.filter(f=>f.status==='concept').length,'Concepten']].map(([v,l])=>`<div class="metric"><strong>${esc(v)}</strong><span>${l}</span></div>`).join('');
  const teller=document.getElementById('navFactuurCount');if(teller){teller.hidden=!telaat;teller.textContent=telaat;}
  q('#facNotice').innerHTML=staat.instellingen&&!compleet()?`<div class="fac-notice"><div><strong>Vul eerst je bedrijfsgegevens aan</strong>Een factuur moet je adres, KvK-nummer en btw-nummer bevatten. Daarna kun je facturen definitief maken en versturen.</div><button type="button" class="btn-red" id="facNoticeBtn">Bedrijfsgegevens invullen</button></div>`:staat.instellingen&&!staat.online.actief?'<div class="fac-notice"><div><strong>Online betalen staat nog niet aan</strong>Klanten zien de factuur wel, maar nog geen iDEAL-knop.</div></div>':'';
  const nb=q('#facNoticeBtn');if(nb)nb.onclick=instellingen;
  const lijst=alle.filter(f=>staat.filter==='alle'||(staat.filter==='open'?f.status==='open':f.status===staat.filter));
  q('#facCount').textContent=staat.geladen?`${lijst.length} ${lijst.length===1?'factuur':'facturen'}`:'';
  q('#facList').innerHTML=lijst.length?lijst.map(f=>{
   const st=stand(f),[label,klasse]=LABEL[st],open=f.termijnen.filter(t=>t.status==='open'),ontvangen=f.termijnen.filter(t=>t.status==='betaald').reduce((s,t)=>s+Number(t.bedrag),0);
   const termen=f.termijnen.map(t=>{const laat=t.status==='open'&&f.status==='open'&&t.vervaldatum&&t.vervaldatum<vandaag();
    return `<div class="fac-term"><div><b>${esc(t.omschrijving)}</b><small>${t.status==='betaald'?`Betaald op ${esc(dag(t.betaald_op))} · ${esc(t.betaald_via||'')}`:t.vervaldatum?`Uiterlijk ${esc(dag(t.vervaldatum))}`:'Geen uiterste datum'}</small></div><div class="fac-right">${f.status==='open'||f.status==='betaald'?(t.status==='open'?`<button type="button" class="fac-mini" data-paid="${esc(t.id)}">Handmatig op betaald zetten</button>`:t.betaald_via==='handmatig'?`<button type="button" class="fac-mini" data-unpaid="${esc(t.id)}">Terugzetten</button>`:''):''}<span class="fac-amount">${euro(t.bedrag)}</span><span class="pill ${t.status==='betaald'?'done':laat?'late':''}">${t.status==='betaald'?'Betaald':laat?'Te laat':'Open'}</span></div></div>`;}).join('');
   const knoppen=f.status==='concept'?`<button type="button" class="btn-red" data-final="${esc(f.id)}">Definitief maken</button><button type="button" class="secondary-button" data-edit="${esc(f.id)}">Bewerken</button><a class="secondary-button" href="${esc(pagina(f))}" target="_blank" rel="noopener">Voorbeeld</a><button type="button" class="secondary-button" data-del="${esc(f.id)}">Verwijderen</button>`
    :`${f.status==='open'?`<button type="button" class="btn-red" data-send="${esc(f.id)}">${f.verstuurd_op?'Opnieuw mailen':'Mail naar klant'}</button>`:''}${f.status!=='geannuleerd'?`<button type="button" class="secondary-button" data-share="${esc(f.id)}">Betaallink delen</button>`:''}<a class="secondary-button" href="${esc(pagina(f))}" target="_blank" rel="noopener">Bekijk factuur</a>${f.status==='open'&&open.length===f.termijnen.length?`<button type="button" class="secondary-button" data-cancel="${esc(f.id)}">Annuleren</button>`:''}`;
   return `<article class="fac-card"><div class="fac-head"><div><h3>${esc(f.nummer||'Concept')}${f.omschrijving?' · '+esc(f.omschrijving):''}</h3><div class="fac-sub">${esc(klant(f))} · ${esc(dag(f.factuurdatum))}${f.leverdatum?' · levering '+esc(dag(f.leverdatum)):''}${f.verstuurd_op?' · gemaild op '+esc(dag(f.verstuurd_op))+' naar '+esc(f.verstuurd_naar||''):f.status==='open'?' · nog niet gemaild':''}</div></div><span class="pill ${klasse}">${label}</span></div><div class="fac-terms">${termen}</div><div class="fac-foot"><div class="fac-total">Totaal <strong>${euro(f.totaal)}</strong>${ontvangen>0&&f.status==='open'?` · ontvangen ${euro(ontvangen)}`:''}</div><div class="fac-actions">${knoppen}</div></div></article>`;
  }).join(''):staat.geladen?`<div class="empty-state"><strong>${alle.length?'Geen facturen in dit filter':'Nog geen facturen'}</strong>${alle.length?'':'Maak je eerste factuur met de knop Nieuwe factuur.'}</div>`:'<p class="hint">Facturen worden opgehaald…</p>';
  const bij=id=>staat.facturen.find(f=>f.id===id);
  const doe=async(knop,body,klaar)=>{knop.disabled=true;const r=await roep(body);knop.disabled=false;if(r.fout)return toast(r.fout);if(r.factuur)zet(r.factuur);if(klaar)klaar(r);};
  sec.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>bewerk(bij(b.dataset.edit)));
  sec.querySelectorAll('[data-final]').forEach(b=>b.onclick=()=>{const f=bij(b.dataset.final);
   if(!compleet()){toast('Vul eerst je bedrijfsgegevens aan');return instellingen();}
   if(!confirm(`Factuur voor ${klant(f)} (${euro(f.totaal)}) definitief maken?\n\nDe factuur krijgt een factuurnummer en kan daarna niet meer worden gewijzigd.`))return;
   doe(b,{actie:'definitief',id:f.id},r=>{toast('Factuur '+r.factuur.nummer+' is definitief');verstuur(r.factuur);});});
  sec.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>{const f=bij(b.dataset.del);if(!confirm(`Concept voor ${klant(f)} verwijderen?`))return;
   doe(b,{actie:'verwijderen',id:f.id},()=>{staat.facturen=staat.facturen.filter(x=>x.id!==f.id);teken();toast('Concept verwijderd');});});
  sec.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=()=>{const f=bij(b.dataset.cancel);if(!confirm(`Factuur ${f.nummer} annuleren?\n\nDe klant kan dan niet meer betalen. Het factuurnummer blijft bewaard voor je administratie.`))return;doe(b,{actie:'annuleren',id:f.id},()=>toast('Factuur geannuleerd'));});
  sec.querySelectorAll('[data-send]').forEach(b=>b.onclick=()=>verstuur(bij(b.dataset.send)));
  sec.querySelectorAll('[data-share]').forEach(b=>b.onclick=()=>deel(bij(b.dataset.share)));
  sec.querySelectorAll('[data-paid]').forEach(b=>b.onclick=()=>{if(!confirm('Deze termijn op betaald zetten? Doe dit alleen als het geld is ontvangen (bijvoorbeeld contant of per overboeking).'))return;doe(b,{actie:'termijn_betaald',termijn_id:b.dataset.paid,betaald:true},()=>toast('Op betaald gezet'));});
  sec.querySelectorAll('[data-unpaid]').forEach(b=>b.onclick=()=>{if(!confirm('Deze termijn weer op open zetten?'))return;doe(b,{actie:'termijn_betaald',termijn_id:b.dataset.unpaid,betaald:false},()=>toast('Teruggezet naar open'));});
 }
 async function laad(){
  const r=await roep({actie:'lijst'});
  if(r.fout){q('#facList').innerHTML=`<div class="empty-state"><strong>Facturen konden niet worden geladen</strong>${esc(r.fout)}</div>`;return;}
  Object.assign(staat,{facturen:r.facturen||[],instellingen:r.instellingen,online:r.online||staat.online,geladen:true});teken();
 }

 /* ---------- Betaallink delen ---------- */
 async function deel(f){
  const tekst=`Factuur ${f.nummer} van ${staat.instellingen?.bedrijfsnaam||SITE_CONFIG.name}. Bekijk de factuur en betaal met iDEAL:`;
  if(navigator.share){try{await navigator.share({title:'Factuur '+f.nummer,text:tekst,url:f.link});return;}catch(e){if(e?.name==='AbortError')return;}}
  try{await navigator.clipboard.writeText(f.link);toast('Betaallink gekopieerd');}catch{window.prompt('Kopieer de betaallink:',f.link);}
 }

 /* ---------- Mailen ---------- */
 function verstuur(f){
  const form=dlgSend.querySelector('form'),open=f.termijnen.filter(t=>t.status==='open');
  form.innerHTML=`<h2>Factuur ${esc(f.nummer)} mailen</h2><p class="hint">De klant krijgt een mail met het overzicht en een knop naar de factuur. Daar betaalt de klant ${open.length>1?'eerst de aanbetaling en later het restant':'het bedrag'} met iDEAL. Je krijgt zelf een kopie.</p>
  <div class="fac-preview">${f.termijnen.map(t=>`<div><span>${esc(t.omschrijving)}${t.vervaldatum?' · uiterlijk '+esc(dag(t.vervaldatum)):''}</span><b>${euro(t.bedrag)}</b></div>`).join('')}</div>
  <label>E-mailadres van de klant<input name="email" type="email" maxlength="200" autocapitalize="none" spellcheck="false" required value="${esc(f.klant_email||'')}"></label>
  <label>Persoonlijk bericht (optioneel)<textarea name="bericht" maxlength="2000" placeholder="Laat leeg voor de standaardtekst: Hierbij ontvang je factuur ${esc(f.nummer)}…"></textarea></label>
  <p class="fac-error" role="alert"></p><div class="actions"><button type="button" class="secondary-button" data-close>Later</button><button type="submit" class="btn-red">Mail versturen</button></div>`;
  form.querySelector('[data-close]').onclick=()=>dlgSend.close();
  form.onsubmit=async e=>{e.preventDefault();const knop=form.querySelector('[type=submit]'),fout=form.querySelector('.fac-error');fout.textContent='';
   if(!form.elements.email.value.trim())return fout.textContent='Vul het e-mailadres van de klant in.';
   knop.disabled=true;knop.textContent='Versturen…';const r=await roep({actie:'versturen',id:f.id,email:form.elements.email.value.trim(),bericht:form.elements.bericht.value});knop.disabled=false;knop.textContent='Mail versturen';
   if(r.fout)return fout.textContent=r.fout;zet(r.factuur);dlgSend.close();toast('Factuur gemaild naar '+r.factuur.verstuurd_naar);};
  dlgSend.showModal();
 }

 /* ---------- Factuur maken / bewerken ---------- */
 function regelRij(r={}){
  const btw=String(r.btw??staat.instellingen?.btw_standaard??9);
  return `<div class="fac-line"><div class="fac-desc"><input name="omschrijving" maxlength="200" placeholder="Omschrijving, bijv. Borrelpakket 30 stuks" value="${esc(r.omschrijving||'')}"><input name="toelichting" maxlength="300" placeholder="Toelichting (optioneel)" value="${esc(r.toelichting||'')}"></div><label><span>Aantal</span><input name="aantal" inputmode="decimal" value="${esc(r.aantal??1)}" aria-label="Aantal"></label><label><span>Prijs per stuk</span><input name="prijs" inputmode="decimal" placeholder="0,00" value="${r.prijs!=null?esc(Number(r.prijs).toFixed(2).replace('.',',')):''}" aria-label="Prijs per stuk"></label><label><span>Btw</span><select name="btw" aria-label="Btw">${[9,21,0].map(b=>`<option value="${b}" ${btw===String(b)?'selected':''}>${b}%</option>`).join('')}</select></label><button type="button" class="fac-del" aria-label="Regel verwijderen" title="Regel verwijderen">×</button></div>`;
 }
 function bewerk(f){
  const nieuw=!f;f=f||{factuurdatum:vandaag(),regels:[{}],termijnen:[]};
  const t=f.termijnen||[],eerste=t.length>1?Number(t[0].procent):100,keuze=!t.length?'50':t.length===1?'100':VOORWAARDEN.some(v=>v[0]===String(eerste))?String(eerste):'anders';
  const form=dlg.querySelector('form'),kor=!!staat.instellingen?.kor;
  form.innerHTML=`<h2>${nieuw?'Nieuwe factuur':'Concept bewerken'}</h2><p class="hint">Je slaat eerst een concept op. Pas als je de factuur definitief maakt, krijgt hij een factuurnummer.</p>
  <h3>Klant</h3><div class="fac-grid"><label>Naam<input name="klant_naam" maxlength="120" value="${esc(f.klant_naam||'')}" autocomplete="off"></label><label>Bedrijf (optioneel)<input name="klant_bedrijf" maxlength="120" value="${esc(f.klant_bedrijf||'')}" autocomplete="off"></label><label>E-mailadres<input name="klant_email" type="email" maxlength="200" autocapitalize="none" spellcheck="false" value="${esc(f.klant_email||'')}" autocomplete="off"></label><label>Telefoon (optioneel)<input name="klant_telefoon" maxlength="40" inputmode="tel" value="${esc(f.klant_telefoon||'')}" autocomplete="off"></label><label>Adres (optioneel)<input name="klant_adres" maxlength="160" value="${esc(f.klant_adres||'')}" autocomplete="off"></label><label>Postcode en plaats (optioneel)<input name="klant_postcode_plaats" maxlength="120" value="${esc(f.klant_postcode_plaats||'')}" autocomplete="off"></label></div>
  <h3>Factuur</h3><label>Waarvoor is de factuur?<input name="betreft" maxlength="160" placeholder="Bijv. Kerstviering 17 december" value="${esc(f.omschrijving||'')}"></label><div class="fac-grid3"><label>Factuurdatum<input name="factuurdatum" type="date" required value="${esc(f.factuurdatum||vandaag())}"></label><label>Lever- of afhaaldatum<input name="leverdatum" type="date" value="${esc(f.leverdatum||'')}"></label><label>Kenmerk klant (optioneel)<input name="referentie" maxlength="80" placeholder="Bijv. inkoopnummer" value="${esc(f.referentie||'')}"></label></div>
  <h3>Wat wordt er geleverd</h3><p class="hint">Vul prijzen in zoals de klant ze betaalt${kor?'':' (inclusief btw)'}.</p><div class="fac-line-head"><span>Omschrijving</span><span>Aantal</span><span>Prijs per stuk</span><span>Btw</span><span></span></div><div id="facLines">${(f.regels?.length?f.regels:[{}]).map(regelRij).join('')}</div>
  <div class="fac-sum"><button type="button" class="secondary-button" id="facAddLine">＋ Regel toevoegen</button><div>Totaal <strong id="facTotal">€ 0,00</strong></div></div>
  <h3>Betaalvoorwaarden</h3><div class="fac-grid"><label>Hoe betaalt de klant?<select name="voorwaarde">${VOORWAARDEN.map(([v,l])=>`<option value="${v}" ${v===keuze?'selected':''}>${l}</option>`).join('')}</select></label><label id="facPctLabel">Percentage aanbetaling<input name="procent" inputmode="decimal" placeholder="Bijv. 35" value="${keuze==='anders'?esc(eerste):''}"></label></div>
  <div class="fac-grid"><label id="facD1Label">Aanbetaling uiterlijk op<input name="datum1" type="date" value="${esc(t.length>1?t[0].vervaldatum||'':'')}"></label><label><span id="facD2Text">Restant uiterlijk op</span><input name="datum2" type="date" value="${esc(t.length?t[t.length-1].vervaldatum||'':'')}"></label></div>
  <div class="fac-preview" id="facTerms"></div>
  <h3>Opmerking op de factuur (optioneel)</h3><textarea name="opmerking" maxlength="1000" placeholder="Bijv. Bezorging om 12:45 uur.">${esc(f.opmerking||'')}</textarea>
  <p class="fac-error" role="alert"></p><div class="actions"><button type="button" class="secondary-button" data-close>Annuleren</button><button type="submit" class="btn-red">Concept opslaan</button></div>`;
  const el=form.elements,lijnen=form.querySelector('#facLines');
  const regels=()=>[...lijnen.querySelectorAll('.fac-line')].map(r=>({omschrijving:r.querySelector('[name=omschrijving]').value.trim(),toelichting:r.querySelector('[name=toelichting]').value.trim(),aantal:getal(r.querySelector('[name=aantal]').value),prijs:getal(r.querySelector('[name=prijs]').value),btw:Number(r.querySelector('[name=btw]').value)}));
  const termijnen=()=>{const v=el.voorwaarde.value,p=v==='anders'?rond(getal(el.procent.value)):Number(v);
   if(p===100)return [{omschrijving:'Volledig bedrag',procent:100,vervaldatum:el.datum2.value||null}];
   if(!(p>0&&p<100))return null;
   return [{omschrijving:`Aanbetaling ${String(p).replace('.',',')}%`,procent:p,vervaldatum:el.datum1.value||null},{omschrijving:`Restant ${String(rond(100-p)).replace('.',',')}%`,procent:rond(100-p),vervaldatum:el.datum2.value||null}];};
  const reken=()=>{
   const totaal=rond(regels().reduce((s,r)=>s+(Number.isFinite(r.aantal)&&Number.isFinite(r.prijs)?rond(r.aantal*r.prijs):0),0));
   form.querySelector('#facTotal').textContent=euro(totaal);
   const v=el.voorwaarde.value;form.querySelector('#facPctLabel').hidden=v!=='anders';form.querySelector('#facD1Label').hidden=v==='100';form.querySelector('#facD2Text').textContent=v==='100'?'Betalen uiterlijk op':'Restant uiterlijk op';
   const ts=termijnen();let rest=totaal;
   form.querySelector('#facTerms').innerHTML=ts?ts.map((x,i)=>{const b=i===ts.length-1?rond(rest):rond(totaal*x.procent/100);rest-=b;return `<div><span>${esc(x.omschrijving)}${x.vervaldatum?' · uiterlijk '+esc(dag(x.vervaldatum)):''}</span><b>${euro(b)}</b></div>`;}).join(''):'<div><span>Vul een percentage tussen 1 en 99 in.</span></div>';
  };
  form.oninput=reken;form.onchange=reken;
  form.querySelector('#facAddLine').onclick=()=>{lijnen.insertAdjacentHTML('beforeend',regelRij());lijnen.lastElementChild.querySelector('input').focus();reken();};
  lijnen.onclick=e=>{const b=e.target.closest('.fac-del');if(!b)return;if(lijnen.children.length>1)b.closest('.fac-line').remove();else b.closest('.fac-line').querySelectorAll('input').forEach(i=>i.value=i.name==='aantal'?'1':'');reken();};
  form.querySelector('[data-close]').onclick=()=>dlg.close();
  form.onsubmit=async e=>{e.preventDefault();const fout=form.querySelector('.fac-error'),knop=form.querySelector('[type=submit]');fout.textContent='';
   const rs=regels().filter(r=>r.omschrijving||r.prijs),ts=termijnen();
   if(!el.klant_naam.value.trim()&&!el.klant_bedrijf.value.trim())return fout.textContent='Vul de naam van de klant of het bedrijf in.';
   if(!rs.length)return fout.textContent='Voeg minstens één regel toe.';
   const mis=rs.findIndex(r=>!r.omschrijving||!(r.aantal>0)||!Number.isFinite(r.prijs));if(mis>=0)return fout.textContent=`Regel ${mis+1}: vul omschrijving, aantal en prijs in.`;
   if(!ts)return fout.textContent='Vul bij de betaalvoorwaarden een percentage tussen 1 en 99 in.';
   const factuur={id:f.id,regels:rs,termijnen:ts};for(const k of ['klant_naam','klant_bedrijf','klant_email','klant_telefoon','klant_adres','klant_postcode_plaats','factuurdatum','leverdatum','referentie','opmerking'])factuur[k]=el[k].value.trim();factuur.omschrijving=el.betreft.value.trim();
   knop.disabled=true;knop.textContent='Opslaan…';const r=await roep({actie:'opslaan',factuur});knop.disabled=false;knop.textContent='Concept opslaan';
   if(r.fout)return fout.textContent=r.fout;zet(r.factuur);dlg.close();toast('Concept opgeslagen');};
  reken();dlg.showModal();
 }

 /* ---------- Bedrijfsgegevens ---------- */
 function instellingen(){
  const s=staat.instellingen;if(!s)return toast('Facturen zijn nog niet geladen');
  const form=dlgSet.querySelector('form');
  form.innerHTML=`<h2>Bedrijfsgegevens op de factuur</h2><p class="hint">Deze gegevens staan op elke nieuwe factuur. Facturen die al definitief zijn, veranderen niet mee.</p>
  <div class="fac-grid"><label>Bedrijfsnaam<input name="bedrijfsnaam" maxlength="120" required value="${esc(s.bedrijfsnaam)}"></label><label>KvK-nummer<input name="kvk" maxlength="20" inputmode="numeric" value="${esc(s.kvk)}"></label><label>Straat en huisnummer<input name="adres" maxlength="160" value="${esc(s.adres)}"></label><label>Postcode en plaats<input name="postcode_plaats" maxlength="120" value="${esc(s.postcode_plaats)}"></label><label>E-mailadres<input name="email" type="email" maxlength="200" autocapitalize="none" value="${esc(s.email)}"></label><label>Telefoon (optioneel)<input name="telefoon" maxlength="40" inputmode="tel" value="${esc(s.telefoon)}"></label></div>
  <h3>Btw</h3><label>Btw-nummer<input name="btw_nummer" maxlength="20" autocapitalize="characters" placeholder="NL000000000B00" value="${esc(s.btw_nummer)}"></label>
  <label class="fac-check"><input type="checkbox" name="kor" ${s.kor?'checked':''}><span>Ik gebruik de kleineondernemersregeling (KOR). Op de factuur staat dan geen btw, maar de zin dat je bent vrijgesteld.</span></label>
  <label>Standaard btw-tarief voor nieuwe regels<select name="btw_standaard">${[9,21,0].map(b=>`<option value="${b}" ${Number(s.btw_standaard)===b?'selected':''}>${b}%${b===9?' (eten en drinken)':''}</option>`).join('')}</select></label>
  <h3>Factuurnummer</h3><div class="fac-grid"><label>Voorvoegsel<input name="prefix" maxlength="8" value="${esc(s.prefix)}"></label><label>Volgende nummer<input name="volgnummer" inputmode="numeric" value="${esc(s.volgnummer)}"></label></div><p class="hint" id="facNrPreview"></p>
  <h3>Overboeken (optioneel)</h3><p class="hint">Vul dit alleen in als klanten ook per bankoverschrijving mogen betalen. Het staat dan onderaan de factuur.</p><div class="fac-grid"><label>IBAN<input name="iban" maxlength="40" autocapitalize="characters" value="${esc(s.iban)}" autocomplete="off"></label><label>Ten name van<input name="iban_tnv" maxlength="120" value="${esc(s.iban_tnv)}" autocomplete="off"></label></div>
  <label>Tekst onderaan de factuur (optioneel)<textarea name="voettekst" maxlength="600" placeholder="Bijv. Bedankt voor je bestelling!">${esc(s.voettekst)}</textarea></label>
  <p class="fac-error" role="alert"></p><div class="actions"><button type="button" class="secondary-button" data-close>Annuleren</button><button type="submit" class="btn-red">Opslaan</button></div>`;
  const el=form.elements,nr=()=>{form.querySelector('#facNrPreview').textContent=`De volgende factuur krijgt nummer ${el.prefix.value.trim()}${vandaag().slice(0,4)}-${String(el.volgnummer.value||1).padStart(4,'0')}. Heb je dit jaar al facturen verstuurd vanuit een ander programma? Zet het volgende nummer dan zo dat de nummers doorlopen.`;};
  form.oninput=nr;nr();form.querySelector('[data-close]').onclick=()=>dlgSet.close();
  form.onsubmit=async e=>{e.preventDefault();const fout=form.querySelector('.fac-error'),knop=form.querySelector('[type=submit]');fout.textContent='';
   const p={kor:el.kor.checked,btw_standaard:Number(el.btw_standaard.value),volgnummer:el.volgnummer.value.trim()};for(const k of ['bedrijfsnaam','kvk','adres','postcode_plaats','email','telefoon','btw_nummer','prefix','iban','iban_tnv','voettekst'])p[k]=el[k].value.trim();
   knop.disabled=true;const r=await roep({actie:'instellingen_opslaan',instellingen:p});knop.disabled=false;
   if(r.fout)return fout.textContent=r.fout;staat.instellingen=r.instellingen;dlgSet.close();teken();toast('Bedrijfsgegevens opgeslagen');};
  dlgSet.showModal();
 }

 q('#facNew').onclick=()=>staat.geladen?bewerk(null):toast('Facturen zijn nog niet geladen');
 q('#facSettings').onclick=instellingen;
 q('#facFilter').onclick=e=>{const b=e.target.closest('[data-f]');if(!b)return;staat.filter=b.dataset.f;q('#facFilter').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));teken();};
 nav.addEventListener('click',()=>{panel('facturenPanel');laad();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!sec.hidden&&staat.geladen&&!document.querySelector('dialog[open]'))laad();});

 const basisRechten=applyRights;applyRights=function(){basisRechten();nav.hidden=!mag();};
 if(currentActor)applyRights();
})();
