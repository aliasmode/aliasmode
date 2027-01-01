(async () => {
 const r={}; const P=new DOMParser();
 const ent=(u,n)=>{const d=P.parseFromString(`<!DOCTYPE a [<!ENTITY % b SYSTEM "${u}">%b;<!ATTLIST a t CDATA "&${n};">]><a/>`,'text/xml').documentElement; return d.nodeName==='a'?d.getAttribute('t'):'ERR '+d.textContent.slice(0,90)};
 for(const n of ['brandShortName','brandFullName','brandShorterName','vendorShortName','trademarkInfo.part1']) r['e_'+n]=ent('chrome://branding/locale/brand.dtd',n);
 const load=u=>{const d=P.parseFromString(`<!DOCTYPE a [<!ENTITY % b SYSTEM "${u}">%b;]><a/>`,'text/xml').documentElement; return d.nodeName==='a'?'ok':'ERR '+d.textContent.slice(0,120)};
 for(const u of ['chrome://branding/locale/brand.dtd','chrome://branding/locale/brand.properties','chrome://branding/locale/nothere.dtd','chrome://global/locale/intl.properties','chrome://global/content/crashes.js','chrome://global/content/buildconfig.html','chrome://browser/content/browser.xhtml','chrome://juggler/content/Helper.js','resource://gre/modules/AppConstants.sys.mjs','resource://gre/modules/UpdateService.sys.mjs','resource://gre/greprefs.js','resource://gre/res/dtd/htmlmathml-f.ent']) r['l_'+u]=load(u);
 // pictures of the brand
 for(const u of ['chrome://branding/content/icon32.png','chrome://branding/content/icon128.png','chrome://branding/content/about-logo.png','chrome://branding/content/about-logo.svg','chrome://branding/content/about-wordmark.svg','chrome://branding/content/document_pdf.svg','chrome://branding/content/nothere.png','chrome://browser/content/logos/tracking-protection.svg']){
  r['i_'+u.slice(9)]=await new Promise(f=>{const i=new Image();i.onload=()=>{let t;try{const c=document.createElement('canvas');c.width=c.height=8;const g=c.getContext('2d');g.drawImage(i,0,0,8,8);t=[...g.getImageData(0,0,8,8).data].reduce((a,b)=>(a*31+b)>>>0,7)}catch(e){t=e.name} f(i.naturalWidth+'x'+i.naturalHeight+' '+t)};i.onerror=()=>f('error');i.src=u})}
 return r})()
