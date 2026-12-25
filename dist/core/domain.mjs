export const STATUS={ready:'可入住',occupied:'在住',dirty:'待清扫',cleaning:'清扫中',inspection:'待复核',maintenance:'维修中'};
export const ROLES={frontdesk:'前台',housekeeping:'客房',supervisor:'主管'};
export const BOOKING_STATUS={reserved:'待到店',checked_in:'已入住',checked_out:'已退房',cancelled:'已取消'};
export class DomainError extends Error {constructor(code,message){super(message);this.code=code;}}
const fail=(code,message)=>{throw new DomainError(code,message);};
export function localDate(d=new Date()){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
export function addDays(date,n){const d=new Date(date+'T12:00:00');d.setDate(d.getDate()+n);return localDate(d);}
export function isDate(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return false;const d=new Date(value+'T12:00:00');return !Number.isNaN(+d)&&localDate(d)===value;}
export function overlaps(a,b){return a.arrival<b.departure&&b.arrival<a.departure;}
export function initialState(today=localDate()){
  const statuses=['occupied','dirty','ready','cleaning','ready','maintenance','inspection','occupied','ready','dirty','occupied','ready'];
  const rooms=Array.from({length:12},(_,i)=>({id:String(i<6?101+i:201+i-6),floor:i<6?1:2,type:i%3===0?'双床房':i%3===1?'大床房':'家庭房',status:statuses[i],note:statuses[i]==='maintenance'?'空调检修':'',version:0}));
  const make=(id,guest,type,roomId,arrival,departure,status='reserved')=>({id,guest,type,roomId,arrival,departure,status,note:'模拟预订'});
  const bookings=[make('B001','示例住客甲','双床房','101',addDays(today,-1),today,'checked_in'),make('B002','示例住客乙','大床房','202',addDays(today,-1),addDays(today,1),'checked_in'),make('B003','示例住客丙','大床房','205',addDays(today,-2),today,'checked_in'),make('B004','示例住客丁','大床房','102',today,addDays(today,2)),make('B005','示例住客戊','家庭房','103',today,addDays(today,1)),make('B006','示例住客己','双床房',null,today,addDays(today,2))];
  return {schema:1,revision:0,rooms,bookings,tasks:rooms.filter(r=>r.status==='dirty'||r.status==='cleaning'||r.status==='inspection').map(r=>({id:`T-${r.id}`,roomId:r.id,status:r.status==='inspection'?'inspection':r.status==='cleaning'?'doing':'todo',checks:r.status==='inspection'?['linen','bathroom','belongings']:[],createdAt:new Date().toISOString()})),audit:[],agentRuns:[]};
}
function entity(list,id,label){const x=list.find(x=>x.id===id);if(!x)fail('NOT_FOUND',`${label}不存在`);return x;}
function requireRole(role,allowed){if(!allowed.includes(role))fail('FORBIDDEN','当前角色不能执行此操作');}
function active(b){return b.status==='reserved'||b.status==='checked_in';}
export function checkArrival(state,bookingId,roomId,today=localDate(),identity=false){
  const b=state.bookings.find(b=>b.id===bookingId), r=state.rooms.find(r=>r.id===roomId);
  const issues=[];
  if(!b)issues.push('预订不存在');if(!r)issues.push('房间不存在');
  if(b&&b.status!=='reserved')issues.push('预订不是待到店状态');
  if(b&&!(b.arrival<=today&&today<b.departure))issues.push('当前日期不在预订入住区间');
  if(r&&r.status!=='ready')issues.push(`房间${STATUS[r.status]||r.status}，还不能入住`);
  if(b&&r&&b.type!==r.type)issues.push('房型与预订不一致');
  if(r&&state.bookings.some(x=>x.id!==bookingId&&x.roomId===roomId&&x.status==='checked_in'))issues.push('房间已有在住记录');
  if(b&&r&&state.bookings.some(x=>x.id!==bookingId&&x.roomId===roomId&&active(x)&&overlaps(b,x)))issues.push('存在日期重叠的有效预订');
  if(!identity)issues.push('尚未确认人工身份核验');
  return {ok:issues.length===0,issues,bookingId,roomId,policyIds:['P01','P05']};
}
export function applyAction(state,action,role,{today=localDate(),now=new Date().toISOString()}={}){
  if(!Object.hasOwn(ROLES,role))fail('FORBIDDEN','未知操作角色');
  if(action.revision!==undefined&&action.revision!==state.revision)fail('STALE','数据已更新，请刷新后重试');
  const next=structuredClone(state);let before='',after='',target='';
  const room=id=>entity(next.rooms,id,'房间');const booking=id=>entity(next.bookings,id,'预订');
  const note=String(action.note||'').trim().slice(0,400);
  switch(action.type){
    case 'create_booking':{
      requireRole(role,['frontdesk']);const x=action.booking||{};
      if(!String(x.guest||'').trim()||String(x.guest).length>40)fail('INVALID','请填写 1–40 字的住客代称');
      if(!['大床房','双床房','家庭房'].includes(x.type))fail('INVALID','请选择有效房型');
      if(!isDate(x.arrival)||!isDate(x.departure)||x.departure<=x.arrival||x.arrival<today)fail('INVALID','入住日期不能早于今天，离店日必须晚于入住日');
      const id=action.id||`B${Date.now()}`;if(next.bookings.some(b=>b.id===id))fail('DUPLICATE','预订编号重复');
      next.bookings.push({id,guest:x.guest.trim(),type:x.type,arrival:x.arrival,departure:x.departure,roomId:null,status:'reserved',note:String(x.note||'').slice(0,400)});target=id;after='待到店';break;
    }
    case 'assign':{
      requireRole(role,['frontdesk']);const b=booking(action.bookingId),r=room(action.roomId);
      if(b.status!=='reserved')fail('STATE','只能为待到店预订分房');
      if(b.type!==r.type)fail('TYPE','房型不匹配');if(r.status==='maintenance')fail('STATE','维修房不能分配');
      if(next.bookings.some(x=>x.id!==b.id&&x.roomId===r.id&&active(x)&&overlaps(b,x)))fail('CONFLICT','该房间已有重叠预订');
      before=b.roomId||'未分房';b.roomId=r.id;target=b.id;after=r.id;break;
    }
    case 'checkin':{
      requireRole(role,['frontdesk']);const b=booking(action.bookingId);const r=room(action.roomId||b.roomId);
      const check=checkArrival(next,b.id,r.id,today,action.identity===true);if(!check.ok)fail('CHECKIN_BLOCKED',check.issues.join('；'));
      before=STATUS[r.status];r.status='occupied';b.status='checked_in';b.roomId=r.id;target=r.id;after=STATUS[r.status];r.version++;break;
    }
    case 'checkout':{
      requireRole(role,['frontdesk']);const r=room(action.roomId);if(r.status!=='occupied')fail('STATE','房间当前没有在住客人');
      const b=next.bookings.find(b=>b.roomId===r.id&&b.status==='checked_in');if(!b)fail('STATE','缺少在住记录，请人工核对');
      b.status='checked_out';before=STATUS[r.status];r.status='dirty';r.version++;target=r.id;after=STATUS[r.status];
      next.tasks=next.tasks.filter(t=>t.roomId!==r.id);next.tasks.push({id:`T-${r.id}-${next.revision+1}`,roomId:r.id,status:'todo',checks:[],createdAt:now});break;
    }
    case 'start_clean':{
      requireRole(role,['housekeeping']);const r=room(action.roomId);if(r.status!=='dirty')fail('STATE','只可开始待清扫房间');
      const task=next.tasks.find(t=>t.roomId===r.id);if(!task)fail('STATE','缺少清扫任务');before=STATUS[r.status];r.status='cleaning';r.version++;task.status='doing';target=r.id;after=STATUS[r.status];break;
    }
    case 'finish_clean':{
      requireRole(role,['housekeeping']);const r=room(action.roomId);if(r.status!=='cleaning')fail('STATE','房间尚未开始清扫');
      const checks=Array.isArray(action.checks)?action.checks:[];if(!['linen','bathroom','belongings'].every(x=>checks.includes(x)))fail('CHECKLIST','请完成布草、卫浴和遗留物检查');
      const task=next.tasks.find(t=>t.roomId===r.id);if(!task)fail('STATE','缺少清扫任务');before=STATUS[r.status];r.status='inspection';r.version++;task.status='inspection';task.checks=[...checks];target=r.id;after=STATUS[r.status];break;
    }
    case 'inspect':{
      requireRole(role,['supervisor']);const r=room(action.roomId);if(r.status!=='inspection')fail('STATE','只可复核待复核房间');
      const task=next.tasks.find(t=>t.roomId===r.id);
      if(action.pass===true&&task&&!['linen','bathroom','belongings'].every(x=>task.checks.includes(x)))fail('CHECKLIST','清扫检查记录不完整');
      if(action.pass!==true&&!note)fail('REASON','退回清扫时请说明原因');
      before=STATUS[r.status];r.status=action.pass===true?'ready':'dirty';r.version++;target=r.id;after=STATUS[r.status];
      next.tasks=next.tasks.filter(t=>t.roomId!==r.id);if(!action.pass)next.tasks.push({id:`T-${r.id}-${next.revision+1}`,roomId:r.id,status:'todo',checks:[],createdAt:now});break;
    }
    case 'maintenance':{
      requireRole(role,['supervisor']);const r=room(action.roomId);if(['occupied','maintenance'].includes(r.status))fail('STATE','在住或维修中的房间不能这样操作');if(!note)fail('REASON','请填写维修原因');
      before=STATUS[r.status];r.status='maintenance';r.note=note;r.version++;next.tasks=next.tasks.filter(t=>t.roomId!==r.id);target=r.id;after=STATUS[r.status];break;
    }
    case 'finish_maintenance':{
      requireRole(role,['supervisor']);const r=room(action.roomId);if(r.status!=='maintenance')fail('STATE','房间不在维修状态');if(!note)fail('REASON','请填写维修完成说明');
      before=STATUS[r.status];r.status='inspection';r.note=note;r.version++;target=r.id;after=STATUS[r.status];break;
    }
    case 'cancel':{
      requireRole(role,['frontdesk']);const b=booking(action.bookingId);if(b.status!=='reserved')fail('STATE','只能取消待到店预订');if(!note)fail('REASON','请填写取消原因');before='待到店';b.status='cancelled';target=b.id;after='已取消';break;
    }
    default:fail('INVALID','未知操作');
  }
  next.revision++;
  next.audit.unshift({id:`A${next.revision}`,at:now,role,action:action.type,target,before,after,note});
  assertInvariants(next);return next;
}
export function assertInvariants(state){
  if(!state||state.schema!==1||!Array.isArray(state.rooms)||!Array.isArray(state.bookings)||!Array.isArray(state.tasks)||!Array.isArray(state.audit)||!Array.isArray(state.agentRuns)||!Number.isInteger(state.revision))fail('INVALID','数据格式不正确');
  if(new Set(state.rooms.map(r=>r.id)).size!==state.rooms.length||new Set(state.bookings.map(b=>b.id)).size!==state.bookings.length)fail('INVALID','编号重复');
  for(const r of state.rooms){if(!Object.hasOwn(STATUS,r.status))fail('INVALID','未知房态');const guests=state.bookings.filter(b=>b.roomId===r.id&&b.status==='checked_in');if(guests.length>1||((r.status==='occupied')!==(guests.length===1)))fail('INVARIANT','房态与在住记录不一致');}
  for(const b of state.bookings){if(!isDate(b.arrival)||!isDate(b.departure)||b.arrival>=b.departure||!Object.hasOwn(BOOKING_STATUS,b.status)||!['大床房','双床房','家庭房'].includes(b.type)||typeof b.guest!=='string')fail('INVALID','预订字段不正确');if(b.roomId){const r=state.rooms.find(r=>r.id===b.roomId);if(!r||r.type!==b.type)fail('INVALID','预订房间或房型不正确');}}
  for(const t of state.tasks)if(!state.rooms.some(r=>r.id===t.roomId)||!Array.isArray(t.checks))fail('INVALID','清扫任务数据不正确');
  const booked=state.bookings.filter(active);for(let i=0;i<booked.length;i++)for(let j=i+1;j<booked.length;j++)if(booked[i].roomId&&booked[i].roomId===booked[j].roomId&&overlaps(booked[i],booked[j]))fail('INVARIANT','有效预订存在重叠');
  return true;
}
export function handover(state,today=localDate()){
  const arrivals=state.bookings.filter(b=>b.arrival===today&&b.status==='reserved');
  const departures=state.bookings
    .filter(b=>b.status==='checked_in'&&b.departure<=today)
    .map(b=>({
      roomId:b.roomId,departure:b.departure,overdue:b.departure<today,
      arrivalToday:arrivals.some(a=>a.roomId===b.roomId)
    }))
    .sort((a,b)=>a.departure.localeCompare(b.departure)||Number(b.arrivalToday)-Number(a.arrivalToday)||a.roomId.localeCompare(b.roomId));
  return {departures,arrivals:arrivals.map(b=>({...b,roomStatus:state.rooms.find(r=>r.id===b.roomId)?.status||'unassigned'})),cleaning:state.rooms.filter(r=>['dirty','cleaning'].includes(r.status)).map(r=>({...r,urgent:arrivals.some(b=>b.roomId===r.id)})),inspection:state.rooms.filter(r=>r.status==='inspection'),maintenance:state.rooms.filter(r=>r.status==='maintenance')};
}
