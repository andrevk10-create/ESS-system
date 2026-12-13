function witHoldDecision(flow,now,want,ready){
 const key='ess_wit_hold_session',s=flow.get(key),rb=flow.get('ess_wit_control_readback'),cfg=flow.get('ess_system_config')||{};
 const mapped=id=>cfg.entities?cfg.entities[id]:id;
 const valid=rb?.deviceId&&rb.configEntryId&&now-rb.at>=0&&now-rb.at<=120000&&rb.remoteEntity===mapped('select.growatt_grid_remote_power_control_enable')&&rb.authorityEntity===mapped('select.growatt_grid_control_authority');
 const clean=valid&&rb.authority===0&&rb.remote===0&&rb.periods===0;
 if(s){
  if(!valid||rb.deviceId!==s.deviceId||rb.configEntryId!==s.configEntryId)return {block:true,status:'Hold · wacht op geldige WIT-registers'};
  const awaitingReply=s.pending&&now-s.sentAt<90000;
  if(awaitingReply)return {block:true,status:'Hold · wacht op servicebevestiging'};
  // A read started before dispatch can finish later and still contain old values.
  const readAfterRelease=Number.isFinite(rb.readStartedAt)&&rb.readStartedAt>s.sentAt&&
   rb.readStartedAt<=rb.at&&now-rb.readStartedAt<=120000;
  // After the reply window, verified hardware state is enough even without an ACK.
  if(s.phase==='release'&&clean&&readAfterRelease){
   flow.set(key,null);return {block:true,released:true,status:'Hold vrijgegeven · normale regeling hervat'};
  }
  const confirmed=rb.at>=s.sentAt&&rb.authority===1&&rb.remote===0&&rb.periods>0;
  if(s.phase==='hold'&&want&&confirmed&&!s.failed&&!s.pending&&now-s.startedAt<105*60000)return {block:true,active:true,status:'Accu sparen · Hold actief'};
  if(s.phase==='hold'&&want&&!s.failed&&now-s.sentAt<90000)return {block:true,status:'Hold · wacht op registerbevestiging'};
  if(s.phase==='release'&&now-s.sentAt<60000)return {block:true,status:'Hold vrijgeven · wacht op registers'};
  const next={...s,phase:'release',sentAt:now,pending:true,failed:false};
  flow.set(key,next);return {block:true,action:'release',session:next,status:'Hold vrijgeven · normale ontlading hervatten'};
 }
 if(!want||!ready||!clean)return null;
 const next={deviceId:rb.deviceId,configEntryId:rb.configEntryId,startedAt:now,sentAt:now,phase:'hold',pending:true};
 flow.set(key,next);return {block:true,action:'hold',session:next,status:'Accu sparen · Hold aanvragen'};
}
module.exports=function witHoldApply(flows){
 const g=flows.find(n=>n.id==='esswitgrid_ctrl1'),ev=flows.find(n=>n.id==='esswitaudi_ctrl1'),ex=flows.find(n=>n.id==='esswitexport_ctrl'),u=flows.find(n=>n.id==='esstpl_battery01');
 if(g.func.includes('const holdDecision='))return;
 const add=n=>{if(!flows.some(x=>x.id===n.id))flows.push(n);};
 const a='if (previous.releasing === true) return stopOwned(previous.releaseReason';
 if(!g.func.includes(a))throw Error('grid anchor');
 const code=`const holdPeer=flow.get('ess_wit_audi_discharge_status')||{};
const holdPhase=[1,2,3].map(i=>{const id='sensor.p1_meter_vermogen_fase_'+i;return fresh(id,15000)?phasePowerW(id):null;});
const holdSafe=holdPhase.every(p=>p!==null&&p<=designPhaseCurrentA*nominalVoltageV)&&fresh('sensor.growatt_battery_battery_power',120000);
const holdWant=mode==='auto'&&socUsable&&priceFresh&&dischargeReserveAdvice?.hold===true&&!scheduledSlot&&holdSafe&&exportState==='disabled'&&String(flow.get('ess_wit_export_mode')||'auto')!=='on'&&!holdPeer.sessionOwned&&!holdPeer.releasing&&!holdPeer.active&&!(Number(holdPeer.pendingUntil)>now)&&!flow.get('ess_wit_command_fault')&&!flow.get('ess_wit_manual_recovery')&&!flow.get('ess_wit_grid_transport');
const holdDecision=witHoldDecision(flow,now,holdWant,!previous.sessionOwned&&!previous.releasing&&flow.get('ess_charging_preferences_ready')===true);
if(holdDecision?.block){
 save(holdDecision.active?'active':'blocked',{...details,active:false,sessionOwned:false,holdActive:holdDecision.active===true,status:holdDecision.status});
 if(holdDecision.released)node.send([null,null,null,null,null,{payload:now},null,null]);
 if(holdDecision.action){const s=holdDecision.session;node.send([null,null,null,null,null,{payload:now},null,{witHoldToken:s.sentAt,payload:{data:{type:'call_service',domain:'growatt_modbus',service:'set_battery_mode',service_data:{device_id:s.deviceId,mode:holdDecision.action}}}}]);}
 return null;
}
details.holdActive=false;
`;
 g.func=witHoldDecision.toString()+'\n'+g.func.replace(a,code+a);
 // Do not let another controller release or adopt an in-progress Hold.
 const gate="if(flow.get('ess_wit_hold_session')){node.status({fill:'yellow',shape:'dot',text:'WIT Hold heeft eigenaarschap'});return null;}\n";
 ev.func=gate+ev.func;ex.func=gate+ex.func;
 const sole='witSoleControllerSession(flow, previous, Date.now());';
 if(g.func.includes(sole))g.func=g.func.replace(sole,"if(!flow.get('ess_wit_hold_session')) "+sole);
 g.outputs=8;g.wires.push(['esswit_hold_api']);
 const api={id:'esswit_hold_api',type:'ha-api',z:g.z,name:'WIT Hold / Release',server:'ess00000000000b',version:1,debugenabled:false,protocol:'websocket',method:'get',path:'',data:'',dataType:'json',responseType:'json',outputProperties:[{property:'witHoldReply',propertyType:'msg',value:'',valueType:'results'}],wires:[['esswit_hold_reply']],x:1400,y:6340};
 add(api);
 add({id:'esswit_hold_reply',type:'function',z:g.z,name:'Bevestig Hold-service en lees registers',func:`const s=flow.get('ess_wit_hold_session');if(!s||s.sentAt!==msg.witHoldToken)return null;flow.set('ess_wit_hold_session',{...s,pending:false,failed:!!msg.error});return [{payload:Date.now()},{payload:Date.now()}];`,outputs:2,wires:[['esswit_readback_request'],['essprefs_save']],x:1660,y:6340});
 add({id:'esswit_hold_catch',type:'catch',z:g.z,name:'Hold-service fout',scope:['esswit_hold_api'],uncaught:false,wires:[['esswit_hold_reply']],x:1410,y:6380});
 const ps=flows.find(n=>n.id==='essprefs_save'),pr=flows.find(n=>n.id==='essprefs_restore');
 const pm="    if(flow.get('ess_wit_idle_recovery_audit')) result.witIdleRecovery=flow.get('ess_wit_idle_recovery_audit');";
 if(!ps.func.includes(pm))throw Error('persist anchor');
 ps.func=ps.func.replace(pm,pm+"\n    const hold=flow.get('ess_wit_hold_session');if(hold)result.witHoldSession=hold;");
 const rm='    for (const [key,value] of Object.entries(candidate)) flow.set(key,value);';
 if(!pr.func.includes(rm))throw Error('restore anchor');
 pr.func=pr.func.replace(rm,`    const hold=saved.witHoldSession;if(hold&&typeof hold.deviceId==='string'&&typeof hold.configEntryId==='string'&&Number.isFinite(hold.startedAt)&&Number.isFinite(hold.sentAt)&&['hold','release'].includes(hold.phase))candidate.ess_wit_hold_session={...hold,phase:'release',pending:false,failed:true,sentAt:0};
`+rm);
 u.format=u.format.replace('Accu sparen (advies)','Accu sparen').replace('Automatische Hold-aansturing nog niet actief.','Hold wordt automatisch aangevraagd wanneer de WIT beschikbaar is.');
};
module.exports.witHoldDecision=witHoldDecision;
