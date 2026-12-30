import {join} from 'node:path'
import {read,put} from './storage.mjs'
// One lifetime per mounted save. Host timers keep AuraBot's persona context and debug gate.
// AuraBot keeps the unsubscribe closures until module unload. Detach the captured save too.
function bindHandler(register,fn){
  const forward=(...args)=>fn?.(...args)
  const off=register(forward)
  return ()=>{fn=null;if(typeof off==='function'&&off!==forward)off()}
}
export function lifetime(raw,session){
  const offs=[],running=new Set()
  let stopped=false
  const valid=()=>!stopped&&session.valid()
  function track(off,fn){
    if(typeof off==='function'&&off!==fn)offs.push(off)
    return off
  }
  function invoke(fn,args){
    if(!valid())return
    const value=fn(...args)
    if(value?.then){
      running.add(value)
      const remove=()=>running.delete(value)
      value.then(remove,remove)
    }
    return value
  }
  const bodies=new WeakMap()
  const http={...raw.core.http}
  http.body=async req=>{
    if(!bodies.has(req))bodies.set(req,raw.core.http.body(req))
    const b=await bodies.get(req)
    if(!valid()||b?._profile&&b._profile!==session.id)throw Error('人格或存档已切换，请重新打开面板')
    if(!b?._profile)return b
    const {_profile,...body}=b
    return body
  }
  const core=new Proxy(raw.core,{get:(target,key)=>key==='http'?http:target[key]})
  const api={...raw,core,alive:valid,onDispose:fn=>track(fn),
    use:id=>valid()?raw.use?.(id):undefined,
    command:c=>track(raw.command({...c,run:(...a)=>invoke(c.run,a)})),
    tool:build=>{
      const make=(...a)=>valid()?build(...a).map(t=>({...t,execute:(...args)=>valid()?invoke(t.execute,args):{ok:false,message:'人格已切换，请刷新会话'}})):[]
      return track(raw.tool(make),make)
    },
    context:fn=>{const f=(...a)=>valid()?fn(...a):'';return track(raw.context(f),f)},
    on:(name,fn)=>{const f=(...a)=>invoke(fn,a);return track(bindHandler(handler=>raw.on(name,handler),f))},
    route:(path,fn,opts)=>{
      const f=(...a)=>{
        if(!valid())return {ok:false,message:'存档已切换'}
        const finish=response=>!valid()?{ok:false,message:'存档已切换，请刷新'}:(path==='/state'||path==='/body/state')?{...response,profileId:session.id,profileName:session.scope}:response
        if(a[0]?.method==='POST'&&a[0].headers){
          return http.body(a[0]).then(()=>invoke(fn,a)).then(finish).catch(e=>({ok:false,message:e.message}))
        }
        const result=invoke(fn,a)
        return result?.then?result.then(finish):finish(result)
      }
      return track(bindHandler(handler=>raw.route(path,handler,opts),f))
    }}
  for(const name of ['every','later'])api[name]=(ms,fn,label)=>{
    let running=false,removed=false
    const timed=name==='every'&&label==='此间'
    const file=join(session.dir,'schedule.json')
    const f=()=>{
      if(!valid()||removed||session.paused||running||name==='every'&&raw.config().debug)return
      if(timed)put(file,{next:Date.now()+ms})
      running=true
      try{
        const r=invoke(fn,[])
        if(r?.then)return r.finally(()=>{running=false})
        running=false
        return r
      }catch(e){running=false;throw e}
    }
    // Persist only the long activity interval. Missed ticks collapse into one fresh check.
    let cancel
    if(timed){
      const next=read(file)?.next||Date.now()+ms
      const wait=Math.max(45000,Math.min(ms,next-Date.now()))
      put(file,{next:Date.now()+wait})
      cancel=raw.later(wait,()=>{
        if(removed||!valid())return
        cancel=raw.every(ms,f,label)
        return f()
      })
    }else cancel=raw[name](ms,f,label)
    return track(()=>{removed=true;if(typeof cancel==='function'&&cancel!==f)cancel()})
  }
  for(const name of ['ask','think','send','sendText','sendSegments'])if(raw[name]||name==='ask'){
    api[name]=async(...args)=>{
      if(!valid())throw Error('原存档任务已停止')
      const result=await raw[name](...args)
      if(!valid())throw Error('原存档任务已失效')
      return result
    }
  }
  return {api,busy:()=>running.size>0,stop(){
    for(const off of offs.splice(0).reverse())try{off()}catch(e){raw.log.warn('清理插件任务失败 '+e.message)}
    stopped=true
  }}
}
