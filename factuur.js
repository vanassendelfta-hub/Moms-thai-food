/* Factuurpagina voor de klant: toont de factuur en laat per termijn met iDEAL betalen (via Mollie).
   De link bevat een geheime code (?t=...). Praat met de serverfunctie mtf-facturen. */
(()=>{
 const API=SITE_CONFIG.supabaseUrl+'/functions/v1/mtf-facturen';
 const par=new URLSearchParams(location.search),token=(par.get('t')||'').trim(),terug=par.get('terug')==='1';
 const $=s=>document.querySelector(s);
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const euro=n=>new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(Number(n)||0);
 const dag=d=>d?new Date(String(d).slice(0,10)+'T12:00:00').toLocaleDateString('nl-NL',{day:'numeric',month:'long',year:'numeric'}):'';
 const aantal=n=>new Intl.NumberFormat('nl-NL',{maximumFractionDigits:2}).format(Number(n)||0);
 const vandaag=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Amsterdam'}).format(new Date());
 let factuur=null,fout='',bezig=false,controle=0,uitkomst='';

 async function roep(body){
  const r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,token})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok||d.fout)throw Error(d.fout||'Er ging iets mis. Probeer het opnieuw.');
  return d;
 }
 function melding(titel,tekst){$('#laden').hidden=true;$('#betaal').hidden=true;$('#vel').hidden=true;$('#melding').hidden=false;$('#meldingTitel').textContent=titel;$('#meldingTekst').textContent=tekst;}

 function tekenBetaal(){
  const f=factuur,el=$('#betaal'),open=f.termijnen.filter(t=>t.status==='open'),eerste=open[0];
  let intro='',status='';
  if(f.status==='concept'){intro='Dit is een voorbeeld. De factuur is nog niet definitief en kan nog niet worden betaald.';}
  else if(f.status==='geannuleerd'){status='<p class="status grijs">Deze factuur is geannuleerd. Je hoeft niets te betalen.</p>';}
  else if(!open.length){status='<p class="status goed"><strong>Deze factuur is volledig betaald.</strong> Bedankt!</p>';}
  else if(controle>0){status='<p class="status wacht" role="status">We controleren je betaling. Dit duurt meestal een paar seconden…</p>';}
  else if(uitkomst==='ok'){status='<p class="status goed" role="status"><strong>Je betaling is ontvangen.</strong> Bedankt!</p>';}
  else if(uitkomst==='niet'){status='<p class="status grijs" role="status">Je betaling is niet afgerond. Je kunt het hieronder opnieuw proberen.</p>';}
  if(f.status==='open'&&open.length)intro=open.length>1||f.termijnen.length>1?(open.length===f.termijnen.length?'Betaal eerst de aanbetaling. Het restant betaal je later via dezelfde link.':'De aanbetaling is binnen. Het restant kun je hieronder betalen.'):'Betaal veilig met iDEAL via je eigen bank.';
  const rijen=f.termijnen.map(t=>{
   const betaald=t.status==='betaald',nu=f.status==='open'&&!betaald&&t.id===eerste?.id,laat=!betaald&&t.vervaldatum&&t.vervaldatum<vandaag;
   const onder=betaald?`Betaald op ${esc(dag(t.betaald_op))}`:t.vervaldatum?`${laat?'Had betaald moeten zijn op':'Uiterlijk'} ${esc(dag(t.vervaldatum))}`:'';
   const actie=betaald?'<span class="vink"><span aria-hidden="true">✓</span> Betaald</span>':f.status!=='open'?'':!f.online?'':`<button type="button" class="knop${nu?'':' later'}" data-betaal="${esc(t.id)}">${nu?'Betaal met iDEAL':'Nu al betalen'}</button>`;
   return `<div class="termijn${betaald?' betaald':''}"><div><b>${esc(t.omschrijving)}</b>${onder?`<small>${onder}</small>`:''}</div><div class="rechts"><span class="bedrag">${euro(t.bedrag)}</span>${actie}</div></div>`;
  }).join('');
  el.innerHTML=`<div class="betaal-kop"><img src="logo.png" alt=""><div><p>${esc(f.afzender.bedrijfsnaam)}</p><h1 id="betaalTitel">${f.nummer?'Factuur '+esc(f.nummer):'Conceptfactuur'}</h1></div></div>${intro?`<p class="intro">${esc(intro)}</p>`:''}${status}<div class="termijnen">${rijen}</div>${fout?`<p class="fout" role="alert">${esc(fout)}</p>`:''}<div class="onder"><p class="veilig">${f.status==='open'&&open.length&&f.online?'Je betaalt in de beveiligde omgeving van je eigen bank.':f.status==='open'&&open.length?'Online betalen is op dit moment niet beschikbaar. Neem contact met ons op.':''}</p><button type="button" class="tekstknop" id="print">Afdrukken of bewaren als pdf</button></div>`;
  el.hidden=false;
  $('#print').onclick=()=>window.print();
  el.querySelectorAll('[data-betaal]').forEach(b=>b.onclick=async()=>{
   if(bezig)return;bezig=true;fout='';const oud=b.textContent;b.disabled=true;b.textContent='Even geduld…';
   try{
    const r=await roep({actie:'betaal',termijn_id:b.dataset.betaal,origin:location.origin});
    if(r.checkout){location.href=r.checkout;return;}
    if(r.betaald){await laad(true);return;}
    throw Error('De betaalpagina kon niet worden geopend. Probeer het opnieuw.');
   }catch(e){fout=e.message;bezig=false;b.disabled=false;b.textContent=oud;tekenBetaal();}
  });
 }

 function tekenVel(){
  const f=factuur,a=f.afzender,vel=$('#vel');
  vel.className='vel'+(f.status==='concept'?' concept':f.status==='geannuleerd'?' geannuleerd':'');
  const regels=f.regels.map(r=>`<tr><td>${esc(r.omschrijving)}${r.toelichting?`<small>${esc(r.toelichting)}</small>`:''}</td><td>${aantal(r.aantal)}</td><td>${euro(r.prijs)}</td><td>${euro(Math.round((Number(r.aantal)*Number(r.prijs)+Number.EPSILON)*100)/100)}</td></tr>`).join('');
  const totalen=a.kor?`<tr class="totaal"><td>Totaal</td><td>${euro(f.totaal)}</td></tr>`
   :f.btw.map(b=>`<tr><td>Bedrag excl. btw (${aantal(b.tarief)}%)</td><td>${euro(b.excl)}</td></tr><tr><td>Btw ${aantal(b.tarief)}%</td><td>${euro(b.btw)}</td></tr>`).join('')+`<tr class="totaal"><td>Totaal incl. btw</td><td>${euro(f.totaal)}</td></tr>`;
  const voorwaarden=f.termijnen.map(t=>`<tr><td>${esc(t.omschrijving)}${t.status==='betaald'?'<span class="label ok">Betaald</span>':f.status==='open'?'<span class="label open">Open</span>':''}</td><td>${t.status==='betaald'?'Betaald op '+esc(dag(t.betaald_op)):t.vervaldatum?'Uiterlijk '+esc(dag(t.vervaldatum)):''}</td><td>${euro(t.bedrag)}</td></tr>`).join('');
  const meta=[['Factuurnummer',f.nummer||'Concept'],['Factuurdatum',dag(f.factuurdatum)],f.leverdatum&&['Leverdatum',dag(f.leverdatum)],f.referentie&&['Kenmerk',f.referentie]].filter(Boolean);
  vel.innerHTML=`<header class="kop"><div class="merk"><img src="logo.png" alt=""><div><strong>${esc(a.bedrijfsnaam)}</strong><span>Thais eten bij jou thuis!</span></div></div><div class="afzender"><b>${esc(a.bedrijfsnaam)}</b><br>${[a.adres,a.postcode_plaats].filter(Boolean).map(esc).join('<br>')}${a.kvk?'<br>KvK '+esc(a.kvk):''}${a.btw_nummer&&!a.kor?'<br>Btw '+esc(a.btw_nummer):''}${a.email?'<br>'+esc(a.email):''}${a.telefoon?'<br>'+esc(a.telefoon):''}</div></header>
  <div class="titelrij"><div><h2>Factuur</h2>${f.omschrijving?`<p class="voor">${esc(f.omschrijving)}</p>`:''}<div class="aan"><h3>Factuur voor</h3><p>${[f.klant_bedrijf&&`<strong>${esc(f.klant_bedrijf)}</strong>`,f.klant_naam&&(f.klant_bedrijf?'t.a.v. '+esc(f.klant_naam):`<strong>${esc(f.klant_naam)}</strong>`),esc(f.klant_adres),esc(f.klant_postcode_plaats)].filter(Boolean).join('<br>')}</p></div></div><dl class="meta">${meta.map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>
  <table class="regels"><thead><tr><th scope="col">Omschrijving</th><th scope="col">Aantal</th><th scope="col">Prijs</th><th scope="col">Bedrag</th></tr></thead><tbody>${regels}</tbody></table>
  <table class="totalen"><tbody>${totalen}</tbody></table>
  ${a.kor?'<p class="blok tekst" style="font-size:13.5px;color:var(--zacht)">Factuur vrijgesteld van omzetbelasting op grond van artikel 25 Wet OB (kleineondernemersregeling).</p>':''}
  <div class="blok"><h3>Betaalvoorwaarden</h3><table class="voorwaarden"><tbody>${voorwaarden}</tbody></table></div>
  ${f.opmerking?`<div class="blok"><h3>Opmerking</h3><p class="tekst">${esc(f.opmerking)}</p></div>`:''}
  ${a.iban?`<div class="blok"><h3>Liever overboeken?</h3><p class="tekst">Maak het bedrag over naar ${esc(a.iban)}${a.iban_tnv?' t.n.v. '+esc(a.iban_tnv):''}${f.nummer?', onder vermelding van factuurnummer '+esc(f.nummer):''}.</p></div>`:''}
  <footer class="voet">${a.voettekst?esc(a.voettekst)+'<br>':''}${[a.bedrijfsnaam,a.website,a.kvk&&'KvK '+a.kvk].filter(Boolean).map(esc).join(' · ')}</footer>`;
  vel.hidden=false;
  document.title=(f.nummer?'Factuur '+f.nummer:'Conceptfactuur')+' – '+a.bedrijfsnaam;
 }

 async function laad(ververs=false){
  const r=await roep({actie:'bekijk',ververs});
  factuur=r.factuur;bezig=false;$('#laden').hidden=true;$('#melding').hidden=true;tekenBetaal();tekenVel();
 }
 /* Terug van de bank: de bevestiging komt soms een paar seconden later. Even blijven kijken. */
 const betaaldAantal=()=>factuur.termijnen.filter(t=>t.status==='betaald').length;
 async function naTerugkomst(){
  let eerder=null;try{eerder=sessionStorage.getItem('mtf_factuur_betaald_'+token);}catch{}
  const voor=eerder===null?null:Number(eerder),klaar=()=>factuur.status!=='open'||(voor!==null&&betaaldAantal()>voor);
  for(controle=6;controle>0&&!klaar();controle--){
   tekenBetaal();await new Promise(r=>setTimeout(r,2500));
   try{await laad(true);}catch{}
  }
  controle=0;
  if(voor!==null)uitkomst=betaaldAantal()>voor?'ok':'niet';
  tekenBetaal();
  try{history.replaceState(null,'',location.pathname+'?t='+token);}catch{}
 }

 if(!/^[a-f0-9]{40,80}$/.test(token)){melding('Deze link klopt niet','Open de link uit de mail opnieuw, of neem contact met ons op via info@momsthaifood.nl.');return;}
 laad(terug).then(()=>{if(terug)return naTerugkomst();}).catch(e=>melding('Factuur niet gevonden',e.message||'Neem contact met ons op via info@momsthaifood.nl.'));
 /* Onthoud hoeveel termijnen betaald waren vóór het vertrek naar de bank, zodat we na terugkomst weten of er iets is bijgekomen. */
 addEventListener('pagehide',()=>{if(factuur)try{sessionStorage.setItem('mtf_factuur_betaald_'+token,String(betaaldAantal()));}catch{}});
})();
