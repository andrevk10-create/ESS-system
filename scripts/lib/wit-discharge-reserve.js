function witDischargeReservePlan(slots,now,options){
 const {storedKwh,capacityKwh,floorSoc,dischargeEfficiency,maxDischargeKw,minimumSpread,houseKwh,hourlyProfile,chargeSlots=[]}=options||{};
 if(![storedKwh,capacityKwh,floorSoc,dischargeEfficiency,maxDischargeKw,minimumSpread,houseKwh].every(Number.isFinite)||capacityKwh<=0||storedKwh<0||storedKwh>capacityKwh||floorSoc<0||floorSoc>100||dischargeEfficiency<=0||dischargeEfficiency>1||maxDischargeKw<=0||houseKwh<0)return null;
 const recharge=chargeSlots.filter(s=>s.end>now&&s.powerKw>0).map(s=>Math.max(now,s.start)).sort((a,b)=>a-b)[0]??Infinity;
 const available=Math.max(0,storedKwh-capacityKwh*floorSoc/100)*dischargeEfficiency;
 const rows=slots.filter(s=>s.end>now&&s.start<recharge&&Number.isFinite(s.allInPrice)).map(s=>{
 const start=Math.max(now,s.start),end=Math.min(recharge,s.end),hours=(end-start)/3600000;
 const demand=Array.isArray(hourlyProfile?.segments)?hourlyProfile.segments.reduce((sum,p)=>sum+Math.max(0,Math.min(end,p.end)-Math.max(start,p.start))/3600000*Math.max(0,p.kwhPerHour),0):houseKwh/24*hours;
 return {start,end,price:s.allInPrice,need:Math.min(Math.max(0,demand-Math.max(0,Number(s.solarKwh)||0)),maxDischargeKw*hours)};
 }).filter(s=>s.end>s.start).sort((a,b)=>a.start-b.start);
 const current=rows.find(s=>s.start<=now&&s.end>now);
 if(!current||available<=0||current.need<.01)return null;
 // Require contiguous published prices up to the reserve horizon.
 let cursor=now;for(const row of rows){if(row.start>cursor+1)return null;cursor=Math.max(cursor,row.end);}
 const future=rows.filter(s=>s.start>=current.end&&s.price>=current.price+minimumSpread&&s.need>.01).sort((a,b)=>b.price-a.price||a.start-b.start);
 let remaining=available;const reserved=[];
 for(const s of future){const kwh=Math.min(remaining,s.need);if(kwh>.001)reserved.push({...s,kwh});remaining-=kwh;if(remaining<=.001)break;}
 const reserveKwh=available-remaining;
 // Hold is all-or-nothing on the WIT: only advise it when current demand would
 // materially consume the energy reserved for higher-value future demand.
 const hold=reserveKwh>.05&&remaining<current.need-.05;
 const next=reserved.slice().sort((a,b)=>a.start-b.start)[0];
 return {hold,advisory:true,currentPrice:current.price,availableKwh:available,reserveKwh,nextDischargeAt:next?new Date(next.start).toISOString():null,nextPrice:next?.price??null,reservedSlots:reserved,validUntil:new Date(current.end).toISOString()};
}
module.exports=function apply(flows){
 const g=flows.find(n=>n.id==='esswitgrid_ctrl1'),m=flows.find(n=>n.id==='ess00000000000a'),u=flows.find(n=>n.id==='esstpl_battery01');
 const marker='const details = {';
 const data=`const dischargeReserveAdvice = mode==='auto'&&priceFresh&&socUsable?witDischargeReservePlan(slots.map(s=>({...s,solarKwh:Math.max(0,witSolarBeforeDeadline(solarWindow,states,now,s.end)-witSolarBeforeDeadline(solarWindow,states,now,Math.max(now,s.start)))*Math.min(.35,reserveProfile.conservativeForecastFactor)})),now,{
 storedKwh:currentStoredKwh,capacityKwh:batteryCapacityKwh,floorSoc:Math.max(reserveMode==='eco'?50:30,value('number.growatt_discharge_cutoff_soc')??0),
 dischargeEfficiency:.95,maxDischargeKw:Number(flow.get('ess_system_config')?.specs?.maximumBatteryPowerKw)||8,minimumSpread:Math.max(.03,minimumBenefitPerKwh),
 houseKwh:reserveProfile.houseReserveKwh,hourlyProfile:houseTimeProfile,chargeSlots:selectedSlots}):null;
`;
 if(!g.func.includes('const dischargeReserveAdvice =')){
 if(!g.func.includes(marker))throw Error('reserve advice anchor missing');
 g.func=witDischargeReservePlan.toString()+'\n'+g.func.replace(marker,data+marker+'\n    dischargeReserveAdvice,');
 }
 const mm="            status:String(witGridChargeStored.status || 'Wacht op regeldata'),";
 if(!m.func.includes('dischargeReserveAdvice:witGridChargeStored')){
 if(!m.func.includes(mm))throw Error('mapper anchor missing');
 m.func=m.func.replace(mm,mm+'\n            dischargeReserveAdvice:witGridChargeStored.dischargeReserveAdvice||null,');
 }
 const ui='<b>WIT slim netladen</b><span>Alle bekende kwartierprijzen</span></div>';
 if(!u.format.includes('Accu sparen (advies)')){
 if(!u.format.includes(ui))throw Error('dashboard anchor missing');
 u.format=u.format.replace(ui,ui+`<div v-if="d.wit?.gridCharge?.dischargeReserveAdvice?.hold" class="control-row"><div><b>Accu sparen (advies)</b><p>Reserveer {{Number(d.wit.gridCharge.dischargeReserveAdvice.reserveKwh).toFixed(1)}} kWh voor duurdere kwartieren. Nu € {{Number(d.wit.gridCharge.dischargeReserveAdvice.currentPrice).toFixed(3)}}/kWh · later € {{Number(d.wit.gridCharge.dischargeReserveAdvice.nextPrice).toFixed(3)}}/kWh. Automatische Hold-aansturing nog niet actief.</p></div></div>`);
 }
};
module.exports.witDischargeReservePlan=witDischargeReservePlan;
