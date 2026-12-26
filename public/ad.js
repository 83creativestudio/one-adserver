(function(){
  var script=document.currentScript;
  if(!script)return;
  var base=new URL(script.src).origin;
  var media={
    mobile:window.matchMedia('(max-width: 767px)'),
    tablet:window.matchMedia('(min-width: 768px) and (max-width: 1199px)'),
    desktop:window.matchMedia('(min-width: 1200px)')
  };
  var clientHint=script.dataset?.oneClient;
  if(window.__oneAdserverScan){window.__oneAdserverScan(clientHint);return;}
  function matches(slot){
    var devices=(slot.dataset.oneDevice || 'all').split(',');
    return devices.some(function(device){
      device=device.trim();
      return device==='all' || !!(media[device] && media[device].matches);
    });
  }
  function centerSlot(slot){
    if(slot.style){
      slot.style.width='100%';
      slot.style.maxWidth='100%';
      slot.style.boxSizing='border-box';
      slot.style.textAlign='center';
    }
    var parent=slot.parentElement;
    if(!parent || !parent.style || !parent.children || !/^(DIV|SECTION|ASIDE)$/i.test(parent.tagName || ''))return;
    // Expand only a wrapper dedicated to ad tags; never change a content column.
    var otherElements=Array.prototype.filter.call(parent.children,function(child){
      return child!==slot && child.tagName!=='SCRIPT' && child.tagName!=='STYLE' &&
        !(child.dataset && child.dataset.onePlacement) &&
        !(child.tagName==='SPAN' && child.classList && child.classList.contains('td-adspot-title'));
    });
    if(otherElements.length || Array.from(parent.childNodes || []).some(function(node){
      return node.nodeType===3 && node.textContent.trim();
    }))return;
    if(parent.dataset)parent.dataset.oneWrapper='1';
    if(!parent.dataset?.oneCollapsed)parent.style.display='block';
    parent.style.width='100%';
    parent.style.boxSizing='border-box';
    parent.style.float='none';
    parent.style.marginLeft='auto';
    parent.style.marginRight='auto';
  }
  // One live decision per page. Never store or send the TC string to ONE.
  var publisher,loaderFailed=false,listening=false,decision=null,waiting=[];
  function cookiePermission(){
    try{
      if(typeof window.getCkyConsent==='function'){
        var c=window.getCkyConsent();
        if(!c.isUserActionCompleted)return null;
        return c.categories.advertisement===true;
      }
      if(document.getElementById && (document.querySelector('script[data-one-cookieyes="required"]') ||
          document.getElementById('cookie-law-info-js') ||
          document.getElementById('cookieyes')))return null;
      return true;
    }catch(_){return false;}
  }
  function flush(){
    var cookies=cookiePermission();
    if(!loaderFailed && cookies!==false && decision!==false && (cookies===null || decision===null))return;
    waiting.splice(0).forEach(function(finish){finish(!loaderFailed && cookies===true && decision===true);});
  }
  function onTC(data,ok){
    decision=null;
    if(!ok || !data || data.cmpStatus==='error')decision=false;
    else if(data.cmpStatus==='loaded'){
      if(data.gdprApplies===false)decision=true;
      else if(data.gdprApplies===true && (data.eventStatus==='tcloaded' || data.eventStatus==='useractioncomplete')){
        // Google Advertising Products, device storage (purpose 1). Google reads
        // the remaining purposes and restrictions directly from the CMP.
        decision=!!data.tcString && data.purpose?.consents?.[1]===true &&
          data.vendor?.consents?.[755]===true && data.publisher?.restrictions?.[1]?.[755]!==0;
      }
    }
    flush();
  }
  function listen(){
    if(listening || typeof window.__tcfapi!=='function')return;
    listening=true;
    try{window.__tcfapi('addEventListener',2,onTC);}
    catch(_){onTC(null,false);}
  }
  function prepare(client){
    if(!/^ca-pub-\d{16}$/.test(client) || (publisher && client!==publisher))return false;
    if(publisher)return !loaderFailed;
    publisher=client;
    function fail(){loaderFailed=true;flush();}
    function start(){
      if(cookiePermission()!==true || loaderFailed)return flush();
      var loader=document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]');
      if(loader){
        var id=new URL(loader.src).searchParams.get('client');
        if(id && id!==client)return fail();
        loader.addEventListener('error',fail,{once:true});
      }else{
        loader=document.createElement('script');
        loader.async=true;
        loader.src='https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client='+client;
        loader.crossOrigin='anonymous';
        loader.onerror=fail;
        document.head.appendChild(loader);
      }
      var fc=window.googlefc=window.googlefc||{};
      (fc.callbackQueue=fc.callbackQueue||[]).push({CONSENT_API_READY:listen});
      listen();
      flush();
    }
    var started=false;
    function update(){
      if(!started && cookiePermission()===true){
        started=true;
        try{start();}catch(_){fail();}
      }else flush();
    }
    if(document.addEventListener){
      document.addEventListener('cookieyes_consent_update',function(){Promise.resolve().then(update);});
      document.addEventListener('DOMContentLoaded',update,{once:true});
    }
    update();
    return !loaderFailed;
  }
  function withConsent(client,done){
    if(!prepare(client))return done(false);
    var timer;
    function finish(allowed){
      if(timer)window.clearTimeout(timer);
      done(allowed);
    }
    waiting.push(finish);
    listen();
    flush();
    if(waiting.includes(finish))timer=window.setTimeout(function(){
      var index=waiting.indexOf(finish);
      if(index!==-1){waiting.splice(index,1);finish(false);}
    },10000);
  }
  function updateWrapper(slot){
    var parent=slot.parentElement;
    if(parent?.dataset?.oneWrapper!=='1')return;
    var children=Array.from(parent.children);
    var empty=children.every(function(child){
      if(child.dataset?.onePlacement)return child.hidden;
      return child.tagName==='SCRIPT' || child.tagName==='STYLE' ||
        (child.tagName==='SPAN' && child.classList.contains('td-adspot-title'));
    });
    if(empty && Array.from(parent.childNodes || []).some(function(node){
      return node.nodeType===3 && node.textContent.trim();
    }))empty=false;
    if(document.readyState==='loading')return;
    if(empty && !parent.hidden){
      parent.hidden=true;
      parent.dataset.oneCollapsed='1';
      parent.style.display='none';
    }else if(!empty && parent.dataset.oneCollapsed){
      parent.hidden=false;
      delete parent.dataset.oneCollapsed;
      parent.style.display='block';
    }
  }
  function collapseSlot(slot,unit){
    if(unit)unit.remove();
    slot.dataset.oneEmpty='1';
    slot.hidden=true;
    updateWrapper(slot);
  }
  function showBanner(slot,ad,unfilledUnit){
    var localAsset=new URL(ad.imageUrl,base).origin===base;
    if(!localAsset && (cookiePermission()!==true || decision===false)){
      collapseSlot(slot,unfilledUnit);
      return;
    }
    var link=document.createElement('a');link.href=ad.clickUrl;link.target='_blank';link.rel='noopener noreferrer sponsored';
    var image=document.createElement('img');if(localAsset)image.crossOrigin='anonymous';image.referrerPolicy='no-referrer';image.alt=ad.name;image.width=ad.width;image.height=ad.height;image.style.maxWidth='100%';image.style.height='auto';image.style.display='block';image.style.marginLeft='auto';image.style.marginRight='auto';
    image.onload=function(){
      if(unfilledUnit){
        if(unfilledUnit.dataset.adStatus!=='unfilled')return;
        unfilledUnit.remove();
        slot.appendChild(link);
      }
      if(slot._onePixel || !matches(slot))return;
      var pixel=new Image();slot._onePixel=pixel;
      pixel.referrerPolicy='no-referrer';pixel.crossOrigin='anonymous';pixel.src=ad.impressionUrl;
    };
    image.onerror=function(){
      if(!unfilledUnit)collapseSlot(slot,link);
      else if(unfilledUnit.dataset.adStatus==='unfilled'){
        collapseSlot(slot,unfilledUnit);
      }
    };
    link.appendChild(image);
    if(!unfilledUnit)slot.appendChild(link);
    image.src=ad.imageUrl;
  }
  function fallbackFromAdsense(slot,unit){
    if(unit.dataset.oneFallback || unit.dataset.adStatus!=='unfilled')return;
    unit.dataset.oneFallback='1';
    fetch(base+'/api/serve?placement='+encodeURIComponent(slot.dataset.onePlacement),{credentials:'omit'}).then(function(response){return response.json()}).then(function(payload){
      if(unit.dataset.adStatus!=='unfilled')return;
      if(payload.ad && payload.ad.provider==='one'){showBanner(slot,payload.ad,unit);return;}
      collapseSlot(slot,unit);
    }).catch(function(){
      if(unit.dataset.adStatus==='unfilled'){
        collapseSlot(slot,unit);
      }
    });
  }
  function showAdsense(slot,ad){
    // Render Google's ad unit in the publisher document, once per slot load.
    var unit=document.createElement('ins');
    unit.className='adsbygoogle';
    unit.style.display='inline-block';
    unit.style.width=ad.width+'px';
    unit.style.height=ad.height+'px';
    unit.style.marginLeft='auto';
    unit.style.marginRight='auto';
    unit.dataset.adClient=ad.client;
    unit.dataset.adSlot=ad.slot;
    slot.appendChild(unit);
    if(typeof MutationObserver!=='undefined'){
      var observer=new MutationObserver(function(){
        var status=unit.dataset.adStatus;
        if(status==='unfilled'){
          observer.disconnect();
          fallbackFromAdsense(slot,unit);
        }else if(status==='filled' || status==='unfill-optimized')observer.disconnect();
      });
      observer.observe(unit,{attributes:true,attributeFilter:['data-ad-status']});
    }
    try{(window.adsbygoogle=window.adsbygoogle||[]).push({});}
    catch(_){
      if(unit.dataset.adStatus || unit.dataset.adsbygoogleStatus)return;
      if(observer)observer.disconnect();
      unit.remove();
      directOnly(slot);
    }
  }
  function directOnly(slot){
    if(slot.dataset.oneDirect)return;
    slot.dataset.oneDirect='1';
    fetch(base+'/api/serve?placement='+encodeURIComponent(slot.dataset.onePlacement),{credentials:'omit'})
      .then(function(response){return response.json();})
      .then(function(payload){
        if(payload.ad?.provider==='one')showBanner(slot,payload.ad);
        else collapseSlot(slot);
      }).catch(function(){collapseSlot(slot);});
  }
  function scan(client){
    if(typeof client==='string')prepare(client);
    document.querySelectorAll('[data-one-placement]').forEach(function(slot){
      centerSlot(slot);
      var eligible=matches(slot);
      if(slot.dataset.oneDevice && slot.dataset.oneDevice!=='all')slot.hidden=!eligible || slot.dataset.oneEmpty==='1';
      updateWrapper(slot);
      if(!eligible || slot.dataset.oneLoaded)return;
      slot.dataset.oneLoaded='1';
      var id=slot.dataset.onePlacement;
      fetch(base+'/api/serve?placement='+encodeURIComponent(id)+'&tag=4',{credentials:'omit'}).then(function(response){return response.json()}).then(function(payload){
        if(payload.publisher)prepare(payload.publisher);
        if(!payload.ad)return collapseSlot(slot);
        var ad=payload.ad;
        if(ad.provider==='adsense'){
          withConsent(ad.client,function(allowed){
            if(!matches(slot)){delete slot.dataset.oneLoaded;return;}
            if(allowed)showAdsense(slot,ad);
            else directOnly(slot);
          });
          return;
        }
        showBanner(slot,ad);
      }).catch(function(){collapseSlot(slot);});
    });
  }
  window.__oneAdserverScan=scan;
  scan(clientHint);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){scan();},{once:true});
  Object.keys(media).forEach(function(device){
    if(media[device].addEventListener)media[device].addEventListener('change',scan);
    else if(media[device].addListener)media[device].addListener(scan);
  });
})();
