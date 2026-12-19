// Owner-only EODHD relay. No database access, no stored provider key.
const SITE = "https://vasigavr1.github.io";
const TICKERS = new Set(["SXR8","SXRV","FLXI","IUSK","FLXC","EXUS","EUNL","IS3N","IUSN","SXRT","IS3R","IS3Q","IS3S","EUNN","SXR2","SXR1","CEBG","QDVE","QDVG","QDVH","QDVF","2B7D","2B7C","2B7A","CEBL","IQQ0","FLXB","VWCE","ZPRR","VVMX","FLXK","FLXT","XXSC","LYBK","2B70","VVSM","DFEN","USPY","ZPRX","ZPRV","XDWH","SPYX","LYXI","Q8Y0","XDWS","XDWI","XDWF","XDWU","XDWM","XDW0","XDEX"]);
type Config = {url:string; publicKey:string; owner:string};
type Fetcher = typeof fetch;
const validDate=(d:unknown):d is string=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
export function createHandler(config:Config,fetcher:Fetcher=fetch){
 return async (req:Request):Promise<Response>=>{
  const origin=req.headers.get("origin");
  const headers={"Access-Control-Allow-Origin":SITE,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Max-Age":"600","Vary":"Origin","Cache-Control":"no-store","Content-Type":"application/json"};
  const reply=(status:number,obj:unknown)=>new Response(JSON.stringify(obj),{status,headers});
  const error=(status:number,message:string)=>reply(status,{ok:false,error:message});
  if(origin!==SITE)return error(403,"Origin not allowed");
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(req.method!=="POST")return error(405,"POST required");
  if(!config.url||!config.publicKey||!config.owner)return error(503,"Refresh relay owner configuration missing");
  const auth=req.headers.get("authorization");
  if(!auth||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth))return error(401,"Sign in required");
  // Validate user token against this project's Auth endpoint. Do not rely on
  // the public API key, decoded claims or the Origin header as authentication.
  try{
   const r=await fetcher(config.url+"/auth/v1/user",{headers:{apikey:config.publicKey,Authorization:auth},redirect:"error",signal:AbortSignal.timeout(8000)});
   if(!r.ok)return error(r.status===401||r.status===403?401:503,"Session verification failed");
   const u=await r.json();if(u.id!==config.owner)return error(403,"Refresh restricted to the configured owner");
  }catch{return error(503,"Session verification unavailable");}
  let body:any;
  try{
   const text=await req.text();if(text.length>4096)return error(413,"Request too large");
   body=JSON.parse(text);
  }catch{return error(400,"Invalid request JSON");}
  const {path,params,key}=body||{};
  if(typeof key!=="string"||!/^[A-Za-z0-9._-]{8,128}$/.test(key))return error(400,"Invalid EODHD key");
  if(!params||typeof params!=="object"||Array.isArray(params))return error(400,"Invalid parameters");
  const query=new URLSearchParams({api_token:key,fmt:"json"});
  if(path==="exchange-symbol-list/XETRA"){
   if(Object.keys(params).length!==0)return error(400,"Invalid directory parameters");
  }else{
   const match=typeof path==="string"&&/^eod\/([A-Z0-9]{2,8})\.XETRA$/.exec(path);
   if(!match||!TICKERS.has(match[1]))return error(400,"Unsupported Xetra ticker");
   const {from,to,period,order}=params;
   if(Object.keys(params).sort().join(",")!=="from,order,period,to"||period!=="d"||order!=="a"||!validDate(from)||!validDate(to)||from>to||to>new Date().toISOString().slice(0,10)||(Date.parse(to)-Date.parse(from))/86400000>366)return error(400,"Invalid one-year daily history window");
   for(const [k,v] of Object.entries({from,to,period,order}))query.set(k,v);
  }
  try{
   const r=await fetcher("https://eodhd.com/api/"+path+"?"+query,{redirect:"error",signal:AbortSignal.timeout(25000),headers:{Accept:"application/json"}});
   // Never forward upstream error bodies, headers, URLs or credentials.
   if(!r.ok)return reply(200,{ok:false,providerStatus:r.status});
   const text=await r.text();if(text.length>4000000)return reply(200,{ok:false,error:"Provider response too large"});
   const data=JSON.parse(text);if(!Array.isArray(data))return reply(200,{ok:false,error:"Invalid provider response"});
   // Limit output to fields consumed by the deterministic engine.
   const clean=path==="exchange-symbol-list/XETRA"?data.map(x=>({Code:x.Code,Name:x.Name,Exchange:x.Exchange,Currency:x.Currency,Isin:x.ISIN||x.Isin,Type:x.Type})):data.map(x=>({date:x.date,close:x.close,adjusted_close:x.adjusted_close}));
   return reply(200,{ok:true,data:clean});
  }catch{return reply(200,{ok:false,error:"Provider network or invalid response"});}
 };
}
if(typeof Deno!=="undefined"){
 const env=Deno.env;let publicKey=env.get("SUPABASE_ANON_KEY")||"";
 try{publicKey=JSON.parse(env.get("SUPABASE_PUBLISHABLE_KEYS")||"{}").default||publicKey;}catch{/* use legacy public key */}
 Deno.serve(createHandler({url:env.get("SUPABASE_URL")||"",publicKey,owner:env.get("ETF_OWNER_ID")||""}));
}
