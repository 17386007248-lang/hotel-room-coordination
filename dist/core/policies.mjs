export const POLICIES = [
  {id:'P01',title:'净房放行与入住',tags:['入住','可住','净房','检查','ready'],text:'只有状态为可入住的房间，且房型与预订一致、当前无其他在住人、入住区间无其他有效预订占用，前台才可办理入住。须完成人工身份核验确认。此演示不采集证件号码。'},
  {id:'P02',title:'退房与清扫交接',tags:['退房','清扫','脏房','保洁'],text:'前台办理退房后，房态必须变为待清扫，自动产生清扫任务。客房人员开始清扫后变为清扫中。完成清扫必须勾选布草、卫浴、遗留物检查，之后进入待复核，不能直接置为可入住。'},
  {id:'P03',title:'主管复核放行',tags:['复核','放行','主管','净房'],text:'主管确认清扫检查记录齐全后才能将待复核房间置为可入住。复核不通过时退回待清扫并说明原因。房态每次变更需记录操作角色、前后状态、时间和说明。'},
  {id:'P04',title:'维修房管理',tags:['维修','故障','空调','maintenance'],text:'非在住房间可由主管置为维修中，并填写原因；维修中房间禁止入住。维修完成后进入待复核，必须通过主管检查后再放行。在住房发生故障应先人工协调住客和换房，本演示不自动改动在住记录。'},
  {id:'P05',title:'预订分房与冲突',tags:['预订','分房','冲突','双床','大床','续住'],text:'分房必须匹配预订房型，禁止给日期区间重叠的有效预订分配同一房间。区间按入住日包含、离店日不包含处理。清扫中房间可作到店前待准备分配，但当天办理入住时仍须可入住。'},
  {id:'P06',title:'权限与数据边界',tags:['权限','角色','数据','隐私','AI'],text:'前台负责预订、入住、退房和取消；客房负责清扫；主管负责检查放行与维修。AI 只可使用只读工具查询房态、检查入住条件和检索制度，不能执行入住或放行。演示角色切换仅用于教学，不是生产身份认证。'},
  {id:'P07',title:'交接与异常',tags:['交班','交接','待办','异常','到店','优先','应退','逾期','离店'],text:'交班时核对今日应退、逾期未退、待到店、待清扫、待复核和维修房。到离店日仅提醒，前台确认退房后才能清扫。优先处理已分配给当日到店预订的待清扫房，但不能跳过清扫与主管复核。前台应主动说明客房准备状态，不承诺未经确认的完成时间。'}
];

export function searchPolicy(query,limit=3){
  const q=String(query).toLowerCase();
  const grams=s=>new Set(Array.from(s).slice(0,-1).map((_,i)=>s.slice(i,i+2)));
  const gs=grams(q);
  return POLICIES.map(p=>{const body=p.title+p.tags.join('')+p.text;let score=0;
    for(const tag of p.tags)if(q.includes(tag.toLowerCase()))score+=8;
    for(const g of gs)if(body.toLowerCase().includes(g))score+=1;
    return {...p,score};
  }).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).filter(p=>p.score>0).slice(0,limit);
}
