const {witApplyReadback,witReadbackResult,witGridTransport,witMeasuredChargeEvidence,witHoldDuringReadbackGap}=require('./wit-control-transport');
const runtime=require('./wit-runtime');
const {witChargeSoc}=require('./wit-soc');
function witReadbackFailure(flow,msg,now){
    if(!Number.isFinite(msg.witReadId)||flow.get('ess_wit_readback_pending')!==msg.witReadId)return null;
    flow.set('ess_wit_control_readback',null);
    flow.set('ess_wit_battery_limits',null);
    flow.set('ess_wit_readback_pending',null);
    flow.set('ess_wit_readback_health',{at:now,ok:false,reason:'WIT-registeruitlezing mislukt'});
    return {payload:now};
}
module.exports=function applyWitControlReadback(flows) {
    const get=id=>flows.find(n=>n.id===id),grid=get('esswitgrid_ctrl1'),z=grid.z;
    // A nodes/full deployment retains flow context. Do not orphan a hardware
    // session by overwriting its ownership when its settings node restarts.
    for(const [id,key] of [['esswitgrid_set01','ess_wit_grid_charge_status'],['esswitaudi_ctrl1','ess_wit_audi_discharge_status']]) {
        const n=get(id),marker=`flow.set('${key}',`;
        if(!n.initialize.includes(marker))throw new Error('WIT initialization insertion point missing: '+id);
        n.initialize=n.initialize.replace(marker,`if (flow.get('${key}') === undefined) ${marker}`);
    }
    const add=n=>{const i=flows.findIndex(x=>x.id===n.id);if(i<0)flows.push(n);else flows[i]=n;};
    const fn=(id,name,func,wires,initialize='')=>({id,type:'function',z,name,func,outputs:wires.length,noerr:0,initialize,finalize:'',libs:[],wires,x:750,y:1800});
    const api=(id,name,data,wires,property='witReply')=>({id,type:'ha-api',z,name,server:'ess00000000000b',version:1,debugenabled:false,protocol:'websocket',method:'get',path:'',data,dataType:'json',responseType:'json',outputProperties:[{property,propertyType:'msg',value:'',valueType:'results'}],wires:[wires],x:450,y:1800});
    add({id:'esswit_readback_inj',type:'inject',z,name:'Lees echte WIT-bediening (60 s)',props:[{p:'payload'}],repeat:'60',once:true,onceDelay:5,wires:[['esswit_readback_request']],x:150,y:1800});
    add(fn('esswit_readback_request','Reserveer WIT-terugmelding',`const now=Date.now(),pending=flow.get('ess_wit_readback_pending');
if(pending && now-pending<120000)return null;
flow.set('ess_wit_readback_pending',now);msg.witReadId=now;return msg;`,[['esswit_readback_registry']],"flow.set('ess_wit_readback_enabled',true);"));
    add(api('esswit_readback_registry','Zoek lokaal gekoppelde WIT','{"type":"config/entity_registry/list"}',['esswit_readback_prepare']));
    add(fn('esswit_readback_prepare','Koppel WIT-registerterugmelding',`const config=flow.get('ess_system_config'),entities=config?.entities;
const remoteRole='select.growatt_grid_remote_power_control_enable',authorityRole='select.growatt_grid_control_authority';
const remoteEntity=entities?entities[remoteRole]:remoteRole,authorityEntity=entities?entities[authorityRole]:authorityRole;
const entries=msg.witReply?.result||msg.witReply;
const remote=Array.isArray(entries)?entries.find(e=>e.entity_id===remoteEntity&&e.platform==='growatt_modbus'):null;
const authority=Array.isArray(entries)?entries.find(e=>e.entity_id===authorityEntity&&e.platform==='growatt_modbus'):null;
if(!remote?.device_id || !authority || remote.device_id!==authority.device_id || remote.config_entry_id!==authority.config_entry_id){flow.set('ess_wit_control_readback',null);flow.set('ess_wit_last_valid_readback',null);flow.set('ess_wit_readback_health',{at:Date.now(),ok:false,reason:'WIT-koppeling gewijzigd'});flow.set('ess_wit_readback_pending',null);return null;}
msg.witBinding={deviceId:remote.device_id,remoteEntity,authorityEntity,configEntryId:remote.config_entry_id};
const socRole='sensor.growatt_battery_battery_soc',socEntity=entities?entities[socRole]:socRole;
const soc=Array.isArray(entries)?entries.find(e=>e.entity_id===socEntity&&e.platform==='growatt_modbus'):null;
// Growatt exposes Battery and Grid as separate HA devices in one inverter entry.
if(soc?.device_id && remote.config_entry_id && soc.config_entry_id===remote.config_entry_id){
 msg.witBinding.socEntity=socEntity;msg.witBinding.socDeviceId=soc.device_id;msg.witBinding.socConfigEntryId=soc.config_entry_id;
}
msg.payload={data:{type:'call_service',domain:'growatt_modbus',service:'get_register_data',service_data:{device_id:remote.device_id,register_type:'holding',start_address:30100,count:1},return_response:true}};return msg;`,[['esswit_readback_authority']]));
    add(api('esswit_readback_authority','Lees WIT-bedieningsbevoegdheid','',['esswit_readback_remote_prepare']));
    add(fn('esswit_readback_remote_prepare','Vraag afstandsbediening en netlaadtoestemming',`msg.witAuthority=msg.witReply?.response||msg.witReply;
msg.payload={data:{type:'call_service',domain:'growatt_modbus',service:'get_register_data',service_data:{device_id:msg.witBinding.deviceId,register_type:'holding',start_address:30407,count:5},return_response:true}};return msg;`,[['esswit_readback_remote']]));
    add(api('esswit_readback_remote','Lees echte WIT-laadopdracht','',['esswit_limits_prepare']));
    add(fn('esswit_limits_prepare','Vraag toegestane accuvermogens',`msg.witRemote=msg.witReply?.response||msg.witReply;
msg.payload={data:{type:'call_service',domain:'growatt_modbus',service:'get_register_data',service_data:{device_id:msg.witBinding.deviceId,register_type:'input',start_address:31210,count:19},return_response:true}};return msg;`,[['esswit_limits_api']]));
    add(api('esswit_limits_api','Lees toegestane accuvermogens','',['esswit_current_prepare']));
    add(fn('esswit_current_prepare','Vraag ingestelde accustroomgrenzen',`msg.witLimits=msg.witReply?.response||msg.witReply;
const p=msg.witLimits,b=msg.witBinding;
// Keep independently measured SOC if a later control/current read fails.
// Its original timestamp bounds use; failures never refresh this reading.
if(b.socEntity && b.socDeviceId && b.configEntryId && b.socConfigEntryId===b.configEntryId && p?.success===true &&
 Array.isArray(p.values) && p.values.length===19 && p.values.every(v=>Number.isInteger(v)&&v>=0&&v<=65535) && p.values[7]<=100)
 flow.set('ess_wit_soc_readback',{...b,reportedSoc:p.values[7],at:Date.now()});
msg.payload={data:{type:'call_service',domain:'growatt_modbus',service:'get_register_data',service_data:{device_id:msg.witBinding.deviceId,register_type:'holding',start_address:910,count:2},return_response:true}};return msg;`,[['esswit_current_api']]));
    add(api('esswit_current_api','Lees ingestelde accustroomgrenzen','',['esswit_limits_save']));
    add(fn('esswit_limits_save','Bewaar actuele accugrenzen',`if(flow.get('ess_wit_readback_pending')!==msg.witReadId)return null;
const p=msg.witLimits,c=msg.witReply?.response||msg.witReply;
// Unused/status words may legally contain 0xffff. Validate the decoded power
// and current fields below rather than rejecting the complete register block.
const words=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(v=>Number.isInteger(v)&&v>=0&&v<=65535);
let limits=null;
if(p?.success===true&&c?.success===true&&words(p.values,19)&&words(c.values,2)) {
 const charge=(p.values[0]*65536+p.values[1])*0.1,discharge=(p.values[2]*65536+p.values[3])*0.1;
 if(charge<=100000&&discharge<=100000&&c.values.every(v=>v<=4200))limits={...msg.witBinding,at:Date.now(),chargePowerW:charge,dischargePowerW:discharge,chargeCurrentA:c.values[0]*0.1,dischargeCurrentA:c.values[1]*0.1};
 if(limits&&p.values[4]>0&&p.values[4]<1000&&p.values[7]<=100&&p.values[13]<=1000) {
  const voltage=p.values[4]*0.1;
  limits.reportedSoc=p.values[7];limits.reportedVoltageV=voltage;limits.reportedTemperatureC=p.values[13]*0.1;
  const history=flow.get('ess_wit_battery_limit_history');
  const previous=Array.isArray(history)&&history.at(-1)?.remoteEntity===msg.witBinding.remoteEntity?history:[];
  flow.set('ess_wit_battery_limit_history',[...previous,{at:limits.at,remoteEntity:limits.remoteEntity,soc:limits.reportedSoc,voltageV:voltage,temperatureC:limits.reportedTemperatureC,allowedChargePowerW:charge,allowedDischargePowerW:discharge,impliedChargeCurrentA:charge/voltage,impliedDischargeCurrentA:discharge/voltage,configuredChargeCurrentA:limits.chargeCurrentA,configuredDischargeCurrentA:limits.dischargeCurrentA}].slice(-1440));
 }
}
flow.set('ess_wit_battery_limits',limits);msg.witReply=msg.witRemote;return msg;`,[['esswit_readback_save']]));
    add(fn('esswit_readback_save','Bewaar gevalideerde WIT-registers',witReadbackResult.toString()+`
if(flow.get('ess_wit_readback_pending')!==msg.witReadId)return null;
const binding={...msg.witBinding,readStartedAt:msg.witReadId};
const readback=witReadbackResult(msg.witAuthority,msg.witReply?.response||msg.witReply,binding,Date.now());
flow.set('ess_wit_control_readback',readback);
if(readback)flow.set('ess_wit_last_valid_readback',readback);
flow.set('ess_wit_readback_health',{at:Date.now(),ok:!!readback,reason:readback?'Echte WIT-registers bevestigd':'WIT-registerwaarden ongeldig'});
flow.set('ess_wit_readback_pending',null);return {payload:Date.now(),witReadbackTick:true};`,[['esswitgrid_transport_reply','esswitgrid_ctrl1']]));
    add({id:'esswit_readback_catch',type:'catch',z,name:'WIT-terugmelding niet beschikbaar',scope:['esswit_readback_registry','esswit_readback_authority','esswit_readback_remote','esswit_limits_api','esswit_current_api'],uncaught:false,wires:[['esswit_readback_error']],x:450,y:1840});
    add(fn('esswit_readback_error','Blokkeer bij ontbrekende WIT-registers',witReadbackFailure.toString()+"\nreturn witReadbackFailure(flow,msg,Date.now());",[['esswitgrid_ctrl1']]));
    for(const id of ['esswit_readback_prepare','esswit_readback_remote_prepare','esswit_limits_prepare','esswit_current_prepare']){
        const n=get(id);n.func="if(flow.get('ess_wit_readback_pending')!==msg.witReadId)return null;\n"+n.func;
    }
    for(const [id,marker] of [['esswitgrid_ctrl1',"const previous = flow.get('ess_wit_grid_charge_status')"],['esswitaudi_ctrl1',"const previous = flow.get('ess_wit_audi_discharge_status')"],['esswitexport_ctrl','const socEntity =']]) {
        const n=get(id);
        if(!n.func.includes(marker))throw new Error('WIT readback insertion point missing: '+id);
        n.func=witApplyReadback.toString()+'\n'+n.func.replace(marker,`witApplyReadback(states, flow.get('ess_system_config'), flow.get('ess_wit_control_readback'), flow.get('ess_wit_readback_enabled'), Date.now());\n${marker}`);
        if(id!=='esswitexport_ctrl')n.func=n.func.replace('        pendingUntil:0,','        pendingUntil:0,\n        commandFault:!!flow.get(\'ess_wit_command_fault\'),');
    }
    const previousMarker="const previous = flow.get('ess_wit_grid_charge_status') || {};";
    grid.func=grid.func.replace(previousMarker,`${previousMarker}
const chargeAck=flow.get('ess_wit_grid_write_ack'), chargeReadback=flow.get('ess_wit_control_readback');
const releaseAck=flow.get('ess_wit_release_ack') || {};
// Recover only a verified ESS command on the same configured device. A stop,
// another controller, changed registers or missing telemetry prevents adoption.
if(!previous.sessionOwned && !previous.releasing && chargeAck?.deviceId && chargeReadback &&
    !flow.get('ess_wit_command_fault') && !flow.get('ess_wit_manual_recovery') &&
    !flow.get('ess_wit_audi_discharge_status')?.sessionOwned &&
    Date.now()-chargeAck.at>=0 && Date.now()-chargeAck.at<=1200000 &&
    Date.now()-chargeReadback.at>=0 && Date.now()-chargeReadback.at<=120000 && chargeReadback.at>=chargeAck.at &&
    Math.max(Number(releaseAck.authority)||0,Number(releaseAck.remote)||0)<chargeAck.sentAt &&
    chargeReadback.deviceId===chargeAck.deviceId && chargeReadback.remoteEntity===chargeAck.remoteEntity &&
    chargeReadback.authorityEntity===chargeAck.authorityEntity &&
    chargeReadback.remoteEntity===(flow.get('ess_system_config')?.entities?.['select.growatt_grid_remote_power_control_enable'] || 'select.growatt_grid_remote_power_control_enable') &&
    chargeReadback.authorityEntity===(flow.get('ess_system_config')?.entities?.['select.growatt_grid_control_authority'] || 'select.growatt_grid_control_authority') &&
    chargeReadback.authority===1 && chargeReadback.remote===1 && chargeReadback.ac===1 && chargeReadback.duration===2 &&
    chargeReadback.periods===0 && chargeReadback.percent===chargeAck.powerPercent && chargeAck.powerPercent>0) {
    previous.sessionOwned=true;
    previous.powerPercent=chargeAck.powerPercent;
    previous.targetPowerW=chargeAck.powerPercent/100*(Number(flow.get('ess_system_config')?.specs?.inverterRatedPowerKw)||18)*1000;
    flow.set('ess_wit_grid_charge_status',{...previous});
}
if(previous.sessionOwned && chargeAck && chargeReadback && Date.now()-chargeAck.at>=0 && Date.now()-chargeAck.at<=120000 && chargeReadback.remote===1 && chargeReadback.percent===chargeAck.powerPercent) {
    // The transport can lower a requested target using newer P1 measurements.
    // Supervise that verified applied command, not the older planner target.
    previous.powerPercent=chargeAck.powerPercent;
    previous.targetPowerW=chargeAck.powerPercent/100*(Number(flow.get('ess_system_config')?.specs?.inverterRatedPowerKw)||18)*1000;
}
`);
    const guardMarker="if (!chargeOption ||";
    grid.func=grid.func.replace(guardMarker,`const transport=flow.get('ess_wit_grid_transport');
if(transport) {
    if(now-transport.startedAt>=240000) {
        if(scheduledSlot && witMeasuredChargeEvidence(flow,global,now,transport)) {
            // Retire only the software reservation, never fabricate a register ACK.
            // A late reply cannot match a new operation ID.
            flow.set('ess_wit_grid_transport',null);
        } else {
            flow.set('ess_wit_command_fault',{at:now,attempts:2,reason:'WIT-opdracht blijft onderweg'});
            return stopOwned('WIT-opdracht duurt te lang · veilig stoppen',details);
        }
    } else {
        const measured=!!scheduledSlot && witMeasuredChargeEvidence(flow,global,now,transport);
        if(!scheduledSlot)return stopOwned('Laadkwartier verstreken',details);
        save(measured?'active':'blocked',{...details,active:measured,sessionOwned:true,powerPercent:previous.powerPercent,targetPowerW:previous.targetPowerW,powerConfirmed:measured,status:measured?'Netladen gemeten · registerbevestiging volgt':'WIT-laadopdracht onderweg · wacht op registerbevestiging'});
        return null;
    }
}
${guardMarker}`);
    grid.func=witMeasuredChargeEvidence.toString()+'\n'+grid.func.replace("const watch = witCommandWatch(flow.get('ess_wit_charge_watch'), now, commandConfirmed || previousCommandConfirmed, powerConfirmed || previousPowerConfirmed);","const measuredWithoutAck=witMeasuredChargeEvidence(flow,global,now,null);\nconst watch = witCommandWatch(flow.get('ess_wit_charge_watch'), now, commandConfirmed || previousCommandConfirmed || measuredWithoutAck, powerConfirmed || previousPowerConfirmed || measuredWithoutAck);\nif(measuredWithoutAck)liveDetails.powerConfirmed=true;");
    // Stop and release still use the existing adapter; only charge writes change.
    grid.wires[0]=['esswitgrid_transport_dispatch'];grid.wires[1]=['esswitgrid_transport_dispatch'];grid.wires[2]=['esswitgrid_transport_dispatch'];
    const helperSource=[runtime.witNumber,runtime.witMeasurementStamp,runtime.witFresh,runtime.witBatteryLimit,witChargeSoc,witReadbackResult,witMeasuredChargeEvidence,witGridTransport].map(f=>f.toString()).join('\n');
    add(fn('esswitgrid_transport_dispatch','Stuur één veilige WIT-laadopdracht',helperSource+"\nreturn witGridTransport(flow,global,msg,false,Date.now());",[['esswitgrid_transport_api'],['esswitgrid_ctrl1']]));
    add(api('esswitgrid_transport_api','Schrijf en controleer WIT-laadregisters','',['esswitgrid_transport_reply']));
    add(fn('esswitgrid_transport_reply','Bevestig echte WIT-laadopdracht',helperSource+"\nreturn witGridTransport(flow,global,msg,true,Date.now());",[['esswitgrid_transport_api'],['esswitgrid_ctrl1']]));
    add({id:'esswitgrid_transport_catch',type:'catch',z,name:'WIT-schrijfopdracht mislukt',scope:['esswitgrid_transport_api'],uncaught:false,wires:[['esswitgrid_transport_reply']],x:450,y:1900});
    for(const id of ['esswitgrid_transport_dispatch','esswitgrid_transport_reply']) {
        const n=get(id); n.outputs=4;n.wires.push(['esswit_readback_request'],['esswitgrid_phase_wait']);
    }
    add({id:'esswitgrid_phase_wait',type:'delay',z,name:'Wacht 3 s op fase-instelling',pauseType:'delay',timeout:'3',timeoutUnits:'seconds',wires:[['esswitgrid_transport_dispatch']],x:1050,y:1900});
};
module.exports.witReadbackFailure=witReadbackFailure;
