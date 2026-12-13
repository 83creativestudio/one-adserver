(function(){
  var script=document.currentScript;
  if(!script)return;
  var base=new URL(script.src).origin;
  var media={
    mobile:window.matchMedia('(max-width: 767px)'),
    tablet:window.matchMedia('(min-width: 768px) and (max-width: 1199px)'),
    desktop:window.matchMedia('(min-width: 1200px)')
  };
  if(window.__oneAdserverScan){window.__oneAdserverScan();return;}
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
    if(otherElements.length)return;
    parent.style.display='block';
    parent.style.width='100%';
    parent.style.boxSizing='border-box';
    parent.style.float='none';
    parent.style.marginLeft='auto';
    parent.style.marginRight='auto';
  }
  function collapseSlot(slot,unit){
    unit.remove();
    slot.dataset.oneEmpty='1';
    slot.hidden=true;
  }
  function showBanner(slot,ad,unfilledUnit){
    var link=document.createElement('a');link.href=ad.clickUrl;link.target='_blank';link.rel='noopener noreferrer sponsored';
    var image=document.createElement('img');image.alt=ad.name;image.width=ad.width;image.height=ad.height;image.style.maxWidth='100%';image.style.height='auto';image.style.display='block';image.style.marginLeft='auto';image.style.marginRight='auto';
    image.onload=function(){
      if(unfilledUnit){
        if(unfilledUnit.dataset.adStatus!=='unfilled')return;
        unfilledUnit.remove();
        slot.appendChild(link);
      }
      if(slot._onePixel || !matches(slot))return;
      var pixel=new Image();slot._onePixel=pixel;pixel.src=ad.impressionUrl;
    };
    image.onerror=function(){
      if(unfilledUnit && unfilledUnit.dataset.adStatus==='unfilled'){
        collapseSlot(slot,unfilledUnit);
      }
    };
    link.appendChild(image);
    if(!unfilledUnit)slot.appendChild(link);
    image.src=ad.imageUrl;
  }
  function fallbackFromAdsense(slot,unit){
    if(unit.dataset.oneFallback)return;
    unit.dataset.oneFallback='1';
    fetch(base+'/api/serve?placement='+encodeURIComponent(slot.dataset.onePlacement)).then(function(response){return response.json()}).then(function(payload){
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
    if(!document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]')){
      var loader=document.createElement('script');
      loader.async=true;
      loader.src='https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client='+encodeURIComponent(ad.client);
      loader.crossOrigin='anonymous';
      document.head.appendChild(loader);
    }
    (window.adsbygoogle=window.adsbygoogle||[]).push({});
  }
  function scan(){
    document.querySelectorAll('[data-one-placement]').forEach(function(slot){
      centerSlot(slot);
      var eligible=matches(slot);
      if(slot.dataset.oneDevice && slot.dataset.oneDevice!=='all')slot.hidden=!eligible || slot.dataset.oneEmpty==='1';
      if(!eligible || slot.dataset.oneLoaded)return;
      slot.dataset.oneLoaded='1';
      var id=slot.dataset.onePlacement;
      fetch(base+'/api/serve?placement='+encodeURIComponent(id)+'&tag=4').then(function(response){return response.json()}).then(function(payload){
        if(!payload.ad)return;
        var ad=payload.ad;
        if(ad.provider==='adsense'){showAdsense(slot,ad);return;}
        showBanner(slot,ad);
      }).catch(function(){/* An empty slot is the fallback. */});
    });
  }
  window.__oneAdserverScan=scan;
  scan();
  Object.keys(media).forEach(function(device){
    if(media[device].addEventListener)media[device].addEventListener('change',scan);
    else if(media[device].addListener)media[device].addListener(scan);
  });
})();
