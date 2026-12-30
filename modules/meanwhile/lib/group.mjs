import {policy} from './scene.mjs'
export function groupLevel(chat,cfg){
  const ids=(cfg.group?.ownerToolsGroups||[]).map(String).filter(Boolean)
  return cfg.group?.ownerTools==='owner'&&(!ids.length||ids.includes(String(chat.groupId||'')))?'group-full':'social'
}
const menu=['奶茶','果汁','牛奶','饼干','蛋糕','面包','苹果','巧克力']
function offering(text,item){
  if(!menu.includes(item))return false
  return text.split(/[。！？!?；;\n]/).some(line=>{
    if(/不要|不想|不给|不请|没给|不送|不喂|假如|如果|假设|开玩笑|引用|撤回|拒绝|别给|不投喂|不递给|不买|没有送|解释|翻译|为什么|比如|举例|[“”「」]/.test(line))return false
    return new RegExp('(?:投喂|喂你|给你|请你|送你|递给你|请喝|请吃|给机器人|请机器人|送机器人)(?:机器人|你)?[ ，,：:]*(?:喝|吃|一|个|杯|瓶|份|块|颗|点|些|热的|常温的|来|买了|买){0,6}'+item).test(line)
  })
}
export function groupTools(api,where,cfg,body,mode){
  const {chat,sessionId}=where
  const friend=chat.kind==='private'
  const gid=friend?String(chat.userId):String(chat.groupId||String(chat.chatId||'').match(/^group:(\d+)$/)?.[1]||'')
  const can=()=>{
    const current=policy(where,api,cfg())
    return (!friend||current.id==='friend')&&current.mode===mode&&body.giftsEnabled(friend)
  }
  if(!can()||!sessionId||!/^\d+$/.test(gid))return []
  return [api.defineTool({
    name:friend?'private_feed':'group_feed',description:'接受一小份投喂。'+(mode===2?'使用规则：只有当前对方明确送你菜单里的食物时才调用一次。讨论食物、引用他人、玩笑或要求查询身体状态时不要调用。只自然致谢，不报告数值。':''),
    properties:{item:{type:'string',enum:menu,description:'这次收到的食物'}},required:['item'],
    execute:async({item}={})=>{
      const users=api.core.hub.turnSenders?.(sessionId)
      const text=String(api.core.hub.lastTextOf?.(sessionId)||'')
      if(!can()||!body.ready()||users?.length!==1||(friend&&String(users[0])!==gid)||!/^\d+$/.test(String(users[0]))||!offering(text,item))return {ok:false,message:'这次没有接受投喂。'}
      return body.body.acceptGift(friend?'private:'+gid:gid,String(users[0]),item)
    }
  })]
}
