'use strict';
(function(root){
  const isTxid=s=>typeof s==='string'&&/^[a-fA-F0-9]{64}$/.test(s);
  const labels={confirmed:'Подтверждена в блоке',mempool:'Ожидает подтверждения',fork:'Вне актуальной цепочки',not_found:'Не найдена узлом'};
  const number=n=>Number.isSafeInteger(n)&&n>=0;
  function validate(r,txid){
    if(!r||r.network!=='testnet'||r.txid!==txid||!Object.hasOwn(labels,r.status)||!number(r.tip)||r.tip<1||!Number.isFinite(Date.parse(r.checked_at)))throw Error('Некорректные сведения Testnet.');
    if(r.status==='confirmed'){
      if(!number(r.block_height)||r.block_height<1||r.block_height>r.tip||r.confirmations!==r.tip-r.block_height+1)throw Error('Несогласованное число подтверждений.');
    }else if(r.block_height!==null||r.confirmations!==(r.status==='not_found'?null:0))throw Error('Некорректный статус Testnet.');
    return r;
  }
  const date=s=>new Date(s).toLocaleString(root.ZFaceI18n?.locale()||'ru-RU');
  function create({document,window,api,isActive}){
    const $=id=>document.getElementById(id);
    let epoch=0,busy=false,listEpoch=0,current=null;
    const active=t=>isActive()&&t===epoch;
    const message=(text='',type='')=>{$('trackMessage').textContent=text;$('trackMessage').dataset.type=type;};
    function controls(){
      $('checkTrack').disabled=busy||!$('trackConsent').checked||!isTxid($('trackTxid').value.trim());
      for(const id of ['trackTxid','trackConsent','trackSave','clearTrackHistory'])$(id).disabled=busy;
    }
    function clearResult(){current=null;$('trackResult').hidden=true;for(const id of ['trackState','trackResultId','trackConfirmations','trackBlock','trackTip','trackTime'])$(id).textContent='';}
    function reset(){epoch++;listEpoch++;busy=false;clearResult();$('trackTxid').value='';$('trackConsent').checked=false;$('trackSave').checked=false;$('trackHistory').replaceChildren();message();controls();}
    function prefill(txid){
      if(!isActive()||!isTxid(txid)||busy)return;
      clearResult();$('trackTxid').value=txid.toLowerCase();$('trackingSection').open=true;
      message('TXID готов к проверке. Подтвердите согласие и нажмите кнопку.');controls();
    }
    function show(r){
      current=r;$('trackState').textContent=labels[r.status];$('trackResultId').textContent=r.txid;
      $('trackConfirmations').textContent=r.confirmations??'—';$('trackBlock').textContent=r.block_height??'—';
      $('trackTip').textContent='Высота узла: '+r.tip;$('trackTime').textContent='Проверено: '+date(r.checked_at);
      $('trackResult').dataset.state=r.status;$('trackResult').hidden=false;
    }
    async function history(){
      const t=epoch,l=++listEpoch;if(!active(t))return;
      try{
        const data=await api('/api/testnet/tracking');if(!active(t)||l!==listEpoch)return;
        if(data.network!=='testnet'||!Array.isArray(data.entries))throw Error('История недоступна.');
        const rows=$('trackHistory');rows.replaceChildren();
        if(!data.entries.length){rows.textContent='Сохранённых проверок пока нет.';return;}
        for(const row of data.entries){
          const r=validate(row,row.txid);if(!isTxid(r.txid))throw Error('Некорректный TXID.');
          const button=document.createElement('button');button.type='button';button.className='tracking-row';
          const state=document.createElement('strong'),id=document.createElement('code'),meta=document.createElement('small');
          state.textContent=labels[r.status];id.textContent=r.txid;
          meta.textContent=(r.confirmations===null?'':r.confirmations+' подтв. · ')+date(r.checked_at);
          button.append(state,id,meta);button.onclick=()=>{if(!busy&&active(t)){prefill(r.txid);show(r);message('Сохранённый снимок. Нажмите «Проверить подтверждения» для обновления.');}};rows.append(button);
        }
      }catch(e){if(active(t)&&l===listEpoch)$('trackHistory').textContent='Не удалось прочитать локальную историю.';}
    }
    async function check(){
      if(!isActive()||busy||!$('trackConsent').checked)return;
      const txid=$('trackTxid').value.trim().toLowerCase(),t=epoch;if(!isTxid(txid))return;
      busy=true;clearResult();controls();message('Запрашиваем статус в Testnet…');
      try{
        const result=await api('/api/testnet/track',{txid,consent:true,save:$('trackSave').checked});
        if(!active(t))return;const r=validate(result,txid);show(r);
        message(r.status==='not_found'?'Узел не нашёл TXID. Это не доказывает, что транзакция не была отправлена.':'Статус получен от Testnet-узла.',r.status==='confirmed'?'ok':'');
        if($('trackSave').checked)await history();
      }catch(e){if(active(t))message(e.message,'error');}
      finally{if(active(t)){busy=false;controls();}}
    }
    $('trackTxid').oninput=()=>{clearResult();message();controls();};$('trackConsent').onchange=controls;
    $('checkTrack').onclick=check;
    $('copyTrack').onclick=async()=>{const t=epoch;if(!current||!active(t))return;try{await window.navigator.clipboard.writeText(current.txid);if(active(t))message('TXID скопирован.','ok');}catch(e){if(active(t))message('Скопируйте TXID вручную.','error');}};
    $('clearTrackHistory').onclick=async()=>{
      if(!isActive()||busy||!(window.ZFaceI18n?message=>window.confirm(window.ZFaceI18n.translate(message)):message=>window.confirm(message))('Удалить все сохранённые проверки с этого компьютера?'))return;
      const t=epoch;busy=true;controls();try{await api('/api/testnet/tracking/clear',{});if(active(t)){await history();message('Локальная история очищена.','ok');}}catch(e){if(active(t))message(e.message,'error');}finally{if(active(t)){busy=false;controls();}}
    };
    $('trackingSection').addEventListener('toggle',()=>{if($('trackingSection').open&&isActive())history();});
    controls();return {reset,prefill};
  }
  const exports={create,validate,isTxid};
  if(typeof module==='object'&&module.exports)module.exports=exports;else root.ZFaceTracking=exports;
})(typeof window==='undefined'?globalThis:window);
