import {useEffect,useState} from 'react';
import {LayoutDashboard,Users,Package,ShoppingBag,Wallet,ShieldCheck,Palette,FileCheck2,ClipboardCheck,Leaf} from 'lucide-react';
import {
  approveAdminTarget,
  createNgoArtisan,
  createNgoProduct,
  getAdminAudit,
  getAdminQueue,
  getAdminScanAlerts,
  getNgoArtisans,
  getNgoOrders,
  getNgoPayouts,
  getNgoProducts,
  revokeAdminTarget,
  updateNgoPayout,
  verifyAdminAudit,
} from '@/api';
import type { AdminAuditRow, AdminQueue, NgoArtisan, NgoOrder, NgoPayout, NgoProduct, ScanAlert } from '@/types';
import { DesignVault } from './DesignVault';
import './operations.css';

type Product={id:string;title:string;artisan:string;craft:string;materials:number;hours:number;rate:number;ngo:number;shipping:number;fee:number;status:string;consent:string;reason?:string};
type Payout={id:string;artisan:string;order:string;amount:number;status:string;reference:string};
const seedProducts:Product[]=[
{id:'PRD-001',title:'Sample bamboo basket',artisan:'Sample artisan A',craft:'Bamboo and cane',materials:250,hours:5,rate:120,ngo:40,shipping:80,fee:30,status:'PENDING',consent:'consented'},
{id:'PRD-002',title:'Sample Warli panel',artisan:'Sample artisan B',craft:'Warli',materials:180,hours:4,rate:150,ngo:35,shipping:70,fee:25,status:'VERIFIED',consent:'consented'},
{id:'PRD-003',title:'Sample Dokra figure',artisan:'Sample artisan C',craft:'Dokra',materials:300,hours:6,rate:140,ngo:50,shipping:100,fee:35,status:'REVOKED',consent:'consented'}];
const seedPayouts:Payout[]=[{id:'PAY-001',artisan:'Sample artisan B',order:'ORD-101',amount:780,status:'READY',reference:''},{id:'PAY-002',artisan:'Sample artisan A',order:'ORD-102',amount:850,status:'PENDING',reference:''}];
const read=<T,>(k:string,seed:T):T=>{try{return JSON.parse(localStorage.getItem('tf4-'+k)||'null')??seed}catch{return seed}};
const money=(n:number)=>'₹'+n.toLocaleString('en-IN');
const nav=[
['dashboard','NGO dashboard',LayoutDashboard,'NGO PORTAL'],['artisan','Artisan onboarding',Users,'NGO PORTAL'],['product','Product wizard',Package,'NGO PORTAL'],['orders','Orders',ShoppingBag,'NGO PORTAL'],['payouts','Payout ledger',Wallet,'NGO PORTAL'],['admin','Admin review queue',ShieldCheck,'ADMIN PANEL'],['register','Register design',Palette,'DESIGN VAULT'],['passport','Public passports',FileCheck2,'DESIGN VAULT'],['licences','Licence desk',Leaf,'DESIGN VAULT'],['tests','Testing & demo',ClipboardCheck,'QUALITY']];
export default function App({ role }: { role: "admin" | "ngo" }) {
 const initialPage = role === "admin" ? "admin" : "dashboard";
 const [page,S]=useState(initialPage),[products,setProducts]=useState(()=>read('products',seedProducts)),[payouts,setPayouts]=useState(()=>read('payouts',seedPayouts)),[audit,setAudit]=useState<string[]>(()=>read('audit',['Demo records initialized'])),[artisans,setArtisans]=useState<any[]>(()=>read('artisans',[])),[tested,setTested]=useState<string[]>(()=>read('tested',[]));
 const [realLoading,setRealLoading]=useState(false);
 const [realError,setRealError]=useState<string|null>(null);
 const [realArtisans,setRealArtisans]=useState<NgoArtisan[]>([]);
 const [realProducts,setRealProducts]=useState<NgoProduct[]>([]);
 const [realOrders,setRealOrders]=useState<NgoOrder[]>([]);
 const [realPayouts,setRealPayouts]=useState<NgoPayout[]>([]);
 const [adminQueue,setAdminQueue]=useState<AdminQueue|null>(null);
 const [adminAudit,setAdminAudit]=useState<AdminAuditRow[]>([]);
 const [auditVerified,setAuditVerified]=useState<{ok:boolean;first_bad_id:number|null}|null>(null);
 const [scanAlerts,setScanAlerts]=useState<ScanAlert[]>([]);
 const activeRealArtisans=realArtisans.filter(a=>a.status==='ACTIVE');
 useEffect(()=>{for(const [k,v] of Object.entries({products,payouts,audit,artisans,tested}))localStorage.setItem('tf4-'+k,JSON.stringify(v))},[products,payouts,audit,artisans,tested]);
 useEffect(()=>{
   if(!role) return;
   let active=true;
   setRealLoading(true);
   setRealError(null);
   const load=async()=>{
     try{
       if(role==="ngo"){
         const [ngoArtisans,ngoProducts,ngoOrders,ngoPayouts]=await Promise.all([
           getNgoArtisans(),getNgoProducts(),getNgoOrders(),getNgoPayouts(),
         ]);
         if(!active)return;
         setRealArtisans(ngoArtisans);
         setRealProducts(ngoProducts);
         setRealOrders(ngoOrders);
         setRealPayouts(ngoPayouts);
         setArtisans(ngoArtisans.map(a=>({id:a.id,name:a.display_name,village:a.village,craft:a.craft_id,consent:a.consent_status,endorsement:a.endorsed_by||''})));
         setProducts(ngoProducts.map(p=>({id:p.id,title:p.title,artisan:p.artisan_id,craft:p.craft_id,materials:p.materials,hours:p.hours,rate:p.rate,ngo:p.ngo_cost,shipping:p.shipping,fee:p.platform_fee,status:p.status,consent:'consented',...(p.price_reason?{reason:p.price_reason}:{})})));
         setPayouts(ngoPayouts.map(p=>({id:p.id,artisan:p.artisan_id||'',order:p.order_id||p.licence_id||'',amount:p.amount,status:p.status,reference:p.bank_reference||''})));
       }else{
         const [queue,auditRows,auditResult,alerts]=await Promise.all([
           getAdminQueue(),getAdminAudit(100,0),verifyAdminAudit(),getAdminScanAlerts(1),
         ]);
         if(!active)return;
         setAdminQueue(queue);
         setAdminAudit(auditRows);
         setAuditVerified(auditResult);
         setScanAlerts(alerts);
         setProducts(queue.products.map(p=>({id:p.id,title:p.title,artisan:p.artisan_id,craft:p.craft_id,materials:p.materials,hours:p.hours,rate:p.rate,ngo:p.ngo_cost,shipping:p.shipping,fee:p.platform_fee,status:p.status,consent:'consented',...(p.price_reason?{reason:p.price_reason}:{})})));
         setAudit(auditRows.map(row=>`${row.ts} — ${row.action}: ${row.target_id}`));
       }
     }catch(err){
       if(!active)return;
       setRealError(err instanceof Error ? err.message : "Dashboard data could not be loaded.");
     }finally{
       if(active)setRealLoading(false);
     }
   };
   void load();
   return()=>{active=false};
 },[role]);
 useEffect(()=>{
   if(role==="admin" && !['admin','passport','licences','tests'].includes(page)) S('admin');
   if(role==="ngo" && ['admin'].includes(page)) S('dashboard');
 },[role,page]);
 const log=(s:string)=>setAudit(a=>[new Date().toLocaleTimeString()+' — '+s,...a]);
 const [form,setForm]=useState<any>({});const change=(k:string,v:any)=>setForm((f:any)=>({...f,[k]:v}));const val=(k:string,d:string|number=''):string=>String(form[k]??d);
 const selectedRealArtisan=activeRealArtisans.find(a=>a.id===val('artisanId'));
 const field=(label:string,k:string,placeholder='',type='text')=><label>{label}<input required={type!=='number'} type={type} min={type==='number'?0:undefined} value={val(k)} placeholder={placeholder} onChange={e=>change(k,type==='number'?Number(e.target.value):e.target.value)}/></label>;
 const select=(label:string,k:string,opts:string[],initial='')=><label>{label}<select value={val(k,initial||opts[0])} onChange={e=>change(k,e.target.value)}>{opts.map(o=><option key={o}>{o}</option>)}</select></label>;
 const button=(text:string,fn:()=>void,kind='')=><button className={'btn '+kind} onClick={fn}>{text}</button>;
 const header=(eyebrow:string,title:string,sub:string)=><div className="heading"><div><small className="eyebrow">{eyebrow}</small><h1>{title}</h1><p>{sub}</p></div></div>;
 const price=(p:Product)=>p.materials+p.hours*p.rate+p.ngo+p.shipping+p.fee;
 function submitProduct(e:React.FormEvent){
   e.preventDefault();
   if(role==="ngo"){
     const artisan=activeRealArtisans.find(a=>a.id===val('artisanId'));
     if(!artisan){setRealError("Select an active NGO artisan profile by its profile ID before submitting a product.");return}
     setRealLoading(true);setRealError(null);
     void createNgoProduct({
       artisan_id:artisan.id,
       craft_id:artisan.craft_id,
       title:val('ptitle'),
       description:val('description',''),
       materials:Number(val('materials',0)),
       hours:Number(val('hours',0)),
       rate:Number(val('rate',0)),
       ngo_cost:Number(val('ngo',0)),
       shipping:Number(val('shipping',0)),
       listed_price:val('listedPrice') ? Number(val('listedPrice')) : null,
     }).then(async()=>{
       setRealProducts(await getNgoProducts());
       setForm({});S('admin');
     }).catch(err=>{
       setRealError(err instanceof Error ? err.message : "Product could not be submitted.");
     }).finally(()=>setRealLoading(false));
     return;
   }
   const p:Product={id:'PRD-'+Date.now().toString().slice(-6),title:val('ptitle'),artisan:val('artisanName','Sample artisan'),craft:val('craft','Warli'),materials:Number(val('materials',0)),hours:Number(val('hours',0)),rate:Number(val('rate',0)),ngo:Number(val('ngo',0)),shipping:Number(val('shipping',0)),fee:Number(val('platformFee',0)),status:'PENDING',consent:'consented'};
   setProducts(x=>[p,...x]);log('Submitted product '+p.id);setForm({});S('admin');
 }
 const tests=['Valid QR token returns VERIFIED','Revoked QR token returns REVOKED','Unknown QR token returns NOT_FOUND','Tampered QR token is rejected','Below-minimum price requires recorded reason','Unconsented content is hidden','Admin action is audit-logged','Licence approval creates one royalty entry','Prototype tested with at least 10 users','Two-minute demo rehearsed'];
 async function submitRealArtisan(displayName='',village='',craft='Warli',endorsedBy=''){
   if(role!=="ngo")return;
   setRealLoading(true);setRealError(null);
   try{
     const created=await createNgoArtisan({
       display_name:displayName,
       village:village,
       craft_id:({Warli:'craft_warli',Gond:'craft_gond',Dokra:'craft_dokra','Bamboo and cane':'craft_dokra','Bodo weaving':'craft_bodo'} as Record<string,string>)[craft]||'craft_warli',
       story:'',
       endorsed_by:endorsedBy||null,
     });
     setRealArtisans(old=>[created,...old]);
     setArtisans(old=>[{id:created.id,name:created.display_name,village:created.village,craft:created.craft_id,consent:created.consent_status,endorsement:created.endorsed_by||''},...old]);
     setForm({});
     alert('Artisan saved to the backend.');
   }catch(err){setRealError(err instanceof Error ? err.message : 'Artisan could not be saved.');}finally{setRealLoading(false)}
 }
 async function updateRealPayout(payoutId:string,status:'PENDING'|'READY'|'PAID',reference=''){
   if(role!=="ngo")return;
   setRealLoading(true);setRealError(null);
   try{
     const updated=await updateNgoPayout(payoutId,{status,...(status==='PAID'&&reference?{bank_reference:reference}:{})});
     setRealPayouts(old=>old.map(p=>p.id===updated.id?updated:p));
     setPayouts(old=>old.map(p=>p.id===updated.id?{...p,status:updated.status,reference:updated.bank_reference||''}:p));
   }catch(err){setRealError(err instanceof Error ? err.message : 'Payout could not be updated.');}finally{setRealLoading(false)}
 }
 async function approveRealTarget(targetId:string,type:'ngo'|'product',checklist?:Record<string,boolean>,reason?:string){
   if(role!=="admin")return;
   setRealLoading(true);setRealError(null);
   try{
     await approveAdminTarget(targetId,{type,...(checklist?{checklist}:{}),...(reason?{reason}:{})});
     const queue=await getAdminQueue();
     setAdminQueue(queue);
     setProducts(queue.products.map(p=>({id:p.id,title:p.title,artisan:p.artisan_id,craft:p.craft_id,materials:p.materials,hours:p.hours,rate:p.rate,ngo:p.ngo_cost,shipping:p.shipping,fee:p.platform_fee,status:p.status,consent:'consented',...(p.price_reason?{reason:p.price_reason}:{})})));
   }catch(err){setRealError(err instanceof Error ? err.message : 'Approval failed.');}finally{setRealLoading(false)}
 }
 async function revokeRealTarget(targetId:string,type:'product'|'artisan'|'ngo',reason:string){
   if(role!=="admin"||!reason.trim())return;
   setRealLoading(true);setRealError(null);
   try{
     await revokeAdminTarget(targetId,{type,reason});
     if(type==='product'||type==='artisan'||type==='ngo'){
       const queue=await getAdminQueue();
       setAdminQueue(queue);
       setProducts(queue.products.map(p=>({id:p.id,title:p.title,artisan:p.artisan_id,craft:p.craft_id,materials:p.materials,hours:p.hours,rate:p.rate,ngo:p.ngo_cost,shipping:p.shipping,fee:p.platform_fee,status:p.status,consent:'consented',...(p.price_reason?{reason:p.price_reason}:{})})));
     }
   }catch(err){setRealError(err instanceof Error ? err.message : 'Revocation failed.');}finally{setRealLoading(false)}
 }
 const allowedGroups = role === "admin"
   ? ['ADMIN PANEL','DESIGN VAULT','QUALITY']
   : role === "ngo"
     ? ['NGO PORTAL','DESIGN VAULT','QUALITY']
     : ['NGO PORTAL','ADMIN PANEL','DESIGN VAULT','QUALITY'];
 const realStatusPanel = role ? (
   <div className="notice" style={{margin:'12px 28px'}}>
     <b>{role === "admin" ? "Admin API connection" : "NGO API connection"}</b>
     {realLoading ? <span> Loading backend data…</span> : null}
     {realError ? <span> {realError}</span> : <span> {role === "admin" ? "Queue, audit and scan data are loaded from the backend." : "Artisans, products, orders and payouts are loaded from the backend."}</span>}
     {role==="ngo"?<div style={{marginTop:8}}><button className="btn primary" disabled={realLoading} onClick={()=>{const name=prompt('Artisan display name','');if(!name?.trim())return;const village=prompt('Village name','');if(!village?.trim())return;void submitRealArtisan(name.trim(),village.trim(),'Warli','')}}>Create real artisan</button></div>:null}
     {role==="ngo"&&realPayouts.length>0?<div style={{marginTop:8}}>{realPayouts.slice(0,5).map(p=><div key={p.id} style={{display:'flex',gap:8,alignItems:'center',marginTop:6}}><span>{p.id} · {p.status} · ₹{p.amount}</span>{p.status==="PENDING"&&<button className="btn" disabled={realLoading} onClick={()=>void updateRealPayout(p.id,'READY')}>Mark READY</button>}{p.status==="READY"&&<button className="btn primary" disabled={realLoading} onClick={()=>{const ref=prompt('Transaction reference (required)','');if(ref?.trim())void updateRealPayout(p.id,'PAID',ref)}}>Mark PAID</button>}</div>)}</div>:null}
     {role==="admin"&&adminQueue?<div style={{marginTop:8}}>{adminQueue.products.slice(0,5).map(p=><div key={p.id} style={{display:'flex',gap:8,alignItems:'center',marginTop:6}}><span>{p.title} · {p.status}</span>{p.status==="PENDING"&&<><button className="btn primary" disabled={realLoading} onClick={()=>void approveRealTarget(p.id,'product',{craft_claim:true,evidence:true,price:true,consent:true},p.price_review==='PENDING'?'Verified after recorded fair-price review':'')}>Approve</button><button className="btn danger" disabled={realLoading} onClick={()=>{const reason=prompt('Revocation reason (required)','');if(reason?.trim())void revokeRealTarget(p.id,'product',reason)}}>Revoke</button></>}</div>)}</div>:null}
   </div>
 ) : null;
 return <div className="shell">{realStatusPanel}<aside className="sidebar"><div className="brand"><span>T</span><div><b>TRIFAIR</b><small>{role === "admin" ? "ADMIN DASHBOARD" : "NGO DASHBOARD"}</small></div></div><div className="workspace">◉ <div><b>Sample Cooperative</b><small>Demo workspace</small></div></div>{allowedGroups.map(g=><section key={g}><small className="group">{g}</small>{nav.filter(n=>n[3]===g&&!(role==="admin"&&n[0]==="register")).map(n=>{const I=n[2] as any;return <button key={n[0] as string} className={'nav '+(page===n[0]?'active':'')} onClick={()=>S(n[0] as string)}><I size={16}/>{n[1] as string}</button>})}</section>)}<div className="side-note"><b>Consent comes first</b><p>Only consented records can be public. Sample data only.</p></div></aside>
 <main><header><span>TRIFAIR / {(nav.find(n=>n[0]===page)?.[1] as string||page).toUpperCase()}</span><button className="btn" onClick={()=>{if(confirm('Reset all demo data?')){Object.keys(localStorage).filter(k=>k.startsWith('tf4-')).forEach(k=>localStorage.removeItem(k));location.reload()}}}>Reset demo</button></header><div className="banner">✦ Sample data and demo only. No real payments. Independent student project.</div>
 {page==='dashboard'&&<div className="page">{header('OPERATIONS / NGO','NGO workspace','A simple control room for artisan onboarding, products and payouts.')}<div className="stats"><article><small>Pending product reviews</small><strong>{products.filter(p=>p.status==='PENDING').length}</strong></article><article><small>Sample orders</small><strong>2</strong></article><article><small>Payouts to review</small><strong>{payouts.filter(p=>p.status!=='PAID').length}</strong></article></div><h2>Quick actions</h2><div className="quick">{([['＋','Artisan onboarding','artisan'],['◇','Product wizard','product'],['↗','Orders','orders'],['≋','Payout ledger','payouts']] as const).map(x=><button key={x[2]} onClick={()=>S(x[2])}><b>{x[0]}</b><strong>{x[1]}</strong><small>Open workspace →</small></button>)}</div><div className="notice">Use fictional records only. Do not collect Aadhaar, bank details or precise location.</div></div>}
 {page==='artisan'&&<div className="page">{header('NGO PORTAL','Artisan onboarding','Create fictional sample records and record consent clearly.')}<form className="card form" onSubmit={e=>{e.preventDefault();const a={id:'ART-'+Date.now().toString().slice(-5),name:val('aname'),village:val('village'),craft:val('acraft','Warli'),consent:val('aconsent','pending'),endorsement:val('endorsement')};setArtisans(x=>[a,...x]);log('Onboarded '+a.id);setForm({});alert('Sample artisan saved')}}><div className="fields">{field('Display name','aname','Sample artisan name')}{field('Sample village','village','Invented village')}{select('Craft','acraft',['Warli','Gond','Dokra','Bamboo and cane','Bodo weaving'])}{select('Consent status','aconsent',['pending','consented','not_consented'])}{field('Community endorsement','endorsement','Sample cooperative endorsement')}</div><p className="notice">Only consented records may be displayed publicly. No Aadhaar, bank data or precise location.</p><button className="btn primary">Save sample artisan</button></form>{artisans.length>0&&<div className="card"><h2>Sample artisans</h2>{artisans.map(a=><p key={a.id}>{a.name} · {a.craft} · <b>{a.consent}</b></p>)}</div>}</div>}
 {page==='product'&&<div className="page">{header('NGO PORTAL','Product wizard','Sample price suggestion. Production must use the shared server-side price endpoint.')}<form className="card form" onSubmit={submitProduct}><div className="fields">{field('Product title','ptitle','Sample craft product')}{role==="ngo"?<label>Artisan profile<select required disabled={realLoading||activeRealArtisans.length===0} value={val('artisanId')} onChange={e=>change('artisanId',e.target.value)}><option value="" disabled>Select an active NGO artisan</option>{activeRealArtisans.map(a=><option key={a.id} value={a.id}>{a.display_name} · {a.id} · {a.village}</option>)}</select></label>:field('Artisan','artisanName','Sample artisan')}{role==="admin"&&select('Craft','craft',['Warli','Gond','Dokra','Bamboo and cane','Bodo weaving'])}{role==="ngo"&&<label>Selected craft<input readOnly value={selectedRealArtisan?.craft_id??''}/></label>}{field('Materials cost (₹)','materials','200','number')}{field('Hours','hours','4','number')}{field('Rate per hour (₹)','rate','120','number')}{field('NGO cost (₹)','ngo','30','number')}{field('Shipping (₹)','shipping','60','number')}{role==="admin"&&field('Platform fee (₹)','platformFee','20','number')}</div><div className="price"><span>Suggested total</span><b>{money(Number(val('materials',200))+Number(val('hours',4))*Number(val('rate',120))+Number(val('ngo',30))+Number(val('shipping',60))+Number(val('platformFee',20)))}</b><span>Artisan share: {money(Number(val('materials',200))+Number(val('hours',4))*Number(val('rate',120)))}</span></div><button className="btn primary" disabled={realLoading||(role==="ngo"&&activeRealArtisans.length===0)}>Submit for admin review</button></form></div>}
 {page==='orders'&&<div className="page">{header('NGO PORTAL','Orders','Sample order status tracker; no real orders or payments.')}<div className="card"><table><thead><tr><th>Order</th><th>Product</th><th>Total</th><th>Status</th></tr></thead><tbody>{['ORD-101|Sample bamboo basket|1000|PLACED','ORD-102|Sample Warli panel|910|NGO_CONFIRMED'].map(row=>{const [id,title,total,status]=row.split('|');return <tr key={id}><td>{id}</td><td>{title}</td><td>{money(Number(total))}</td><td><select defaultValue={status}>{['PLACED','NGO_CONFIRMED','PACKED','SHIPPED','DELIVERED'].map(s=><option key={s}>{s}</option>)}</select></td></tr>})}</tbody></table></div></div>}
 {page==='payouts'&&<div className="page">{header('NGO PORTAL','Payout ledger','Ledger tracking only. This prototype does not transfer money.')}<button className="btn" onClick={()=>{const csv='id,artisan,order,amount,status,reference\\n'+payouts.map(p=>[p.id,p.artisan,p.order,p.amount,p.status,p.reference].join(',')).join('\\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='sample-payout-ledger.csv';a.click()}}>Export CSV ↓</button><div className="card"><table><thead><tr><th>ID</th><th>Artisan</th><th>Order</th><th>Amount</th><th>Status</th><th>Reference / action</th></tr></thead><tbody>{payouts.map(p=><tr key={p.id}><td>{p.id}</td><td>{p.artisan}</td><td>{p.order}</td><td>{money(p.amount)}</td><td>{p.status}</td><td><input placeholder="Sample reference only" value={p.reference} onChange={e=>setPayouts(old=>old.map(x=>x.id===p.id?{...x,reference:e.target.value}:x))}/><button className="btn" onClick={()=>setPayouts(old=>old.map(x=>x.id===p.id?{...x,status:x.status==='PENDING'?'READY':'PAID'}:x))}>Update status</button></td></tr>)}</tbody></table></div></div>}
 {page==='admin'&&<div className="page">{header('ADMIN PANEL','Review & verification','Checklist: craft claim · evidence · price · consent.')}<div className="stats"><article><small>Pending</small><strong>{products.filter(p=>p.status==='PENDING').length}</strong></article><article><small>Verified</small><strong>{products.filter(p=>p.status==='VERIFIED').length}</strong></article><article><small>Revoked</small><strong>{products.filter(p=>p.status==='REVOKED').length}</strong></article></div><div className="card"><table><thead><tr><th>Product</th><th>Artisan / craft</th><th>Price</th><th>Consent</th><th>Status</th><th>Decision</th></tr></thead><tbody>{products.map(p=><tr key={p.id}><td>{p.title}<small>{p.id}</small></td><td>{p.artisan}<small>{p.craft}</small></td><td>{money(price(p))}<small>Artisan share {money(p.materials+p.hours*p.rate)}</small></td><td>{p.consent}</td><td><b className={p.status==='VERIFIED'?'green':p.status==='REVOKED'?'red':'amber'}>{p.status}</b></td><td>{button('Approve',()=>{if(p.consent!=='consented'){alert('Cannot approve unconsented content');return}setProducts(x=>x.map(y=>y.id===p.id?{...y,status:'VERIFIED'}:y));log('Approved '+p.id)})}{button('Revoke',()=>{const reason=prompt('Reason for revocation (required)');if(reason?.trim()){setProducts(x=>x.map(y=>y.id===p.id?{...y,status:'REVOKED',reason}:y));log('Revoked '+p.id+': '+reason)}},'danger')}</td></tr>)}</tbody></table></div><div className="notice">Production below-minimum price review and live QR revocation must be enforced by the shared backend.</div></div>}
 {page==='register'&&<DesignVault page="register" role={role}/>}
 {page==='passport'&&<DesignVault page="passport" role={role}/>}
 {page==='licences'&&<DesignVault page="licences" role={role}/>}
 {page==='tests'&&<div className="page">{header('QUALITY ASSURANCE','Testing & demo checklist','Mark an item only after actually testing it. Saved in this browser.')}<div className="progress"><span style={{width:(tested.length/tests.length*100)+'%'}}/></div><p>{tested.length} of {tests.length} completed</p><div className="card checks">{tests.map(t=><label key={t}><input type="checkbox" checked={tested.includes(t)} onChange={e=>setTested(x=>e.target.checked?[...x,t]:x.filter(y=>y!==t))}/>{t}</label>)}</div><div className="notice">This UI does not implement signed QR tokens or live verification. Do not claim QR security tests passed until integrated with the shared backend. The brief also requires user testing with at least 10 people.</div><div className="card"><h2>Recent demo audit events</h2>{audit.slice(0,10).map((a,i)=><p key={i}>{a}</p>)}</div></div>}
 <footer>TRIFAIR · Feature 4 prototype <span>Mahua dusk · sample data only</span></footer></main></div>
}
